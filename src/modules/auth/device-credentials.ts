import { randomBytes } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import type { DevicePrincipal } from "./principal.js";

const KEY_PREFIX = "rvd";
const KEY_PATTERN = /^rvd_([A-Za-z0-9_-]{12})_([A-Za-z0-9_-]{43})$/;

export interface StoredDeviceCredential {
	id: string;
	deviceId: string;
	deviceStatus: "ACTIVE" | "DISABLED" | "RETIRED";
	keyPrefix: string;
	secretHash: string;
	expiresAt: Date | null;
	revokedAt: Date | null;
}

export interface NewDeviceCredential {
	deviceId: string;
	keyPrefix: string;
	secretHash: string;
	expiresAt: Date | null;
	createdAt: Date;
}

export interface DeviceCredentialRepository {
	create(input: NewDeviceCredential): Promise<{ id: string }>;
	findByPrefix(keyPrefix: string): Promise<StoredDeviceCredential | null>;
	rotate(
		currentCredentialId: string,
		currentExpiresAt: Date,
		input: NewDeviceCredential,
	): Promise<{ id: string }>;
	revoke(credentialId: string, revokedAt: Date): Promise<boolean>;
}

export interface IssuedDeviceCredential {
	id: string;
	key: string;
	expiresAt: Date | null;
}

export class DeviceAuthenticationError extends Error {
	override readonly name = "DeviceAuthenticationError";
}

function encode(bytes: number): string {
	return randomBytes(bytes).toString("base64url");
}

async function hashSecret(secret: string): Promise<string> {
	return hash(secret, {
		algorithm: 2,
		memoryCost: 19_456,
		timeCost: 2,
		parallelism: 1,
		outputLen: 32,
	});
}

export class DeviceCredentialService {
	constructor(
		private readonly credentials: DeviceCredentialRepository,
		private readonly now: () => Date = () => new Date(),
	) {}

	async issue(
		deviceId: string,
		expiresAt: Date | null = null,
	): Promise<IssuedDeviceCredential> {
		const createdAt = this.now();
		if (expiresAt && expiresAt <= createdAt) {
			throw new RangeError("Device credential expiry must be in the future");
		}

		const keyPrefix = encode(9);
		const secret = encode(32);
		const stored = await this.credentials.create({
			deviceId,
			keyPrefix,
			secretHash: await hashSecret(secret),
			expiresAt,
			createdAt,
		});
		return {
			id: stored.id,
			key: `${KEY_PREFIX}_${keyPrefix}_${secret}`,
			expiresAt,
		};
	}

	async authenticate(key: string): Promise<DevicePrincipal> {
		const parsed = KEY_PATTERN.exec(key);
		if (!parsed)
			throw new DeviceAuthenticationError("Device credential is invalid");
		const [, keyPrefix, secret] = parsed;
		if (!keyPrefix || !secret) {
			throw new DeviceAuthenticationError("Device credential is invalid");
		}

		const credential = await this.credentials.findByPrefix(keyPrefix);
		const now = this.now();
		if (
			credential?.deviceStatus !== "ACTIVE" ||
			credential.revokedAt ||
			(credential.expiresAt && credential.expiresAt <= now) ||
			!(await verify(credential.secretHash, secret))
		) {
			throw new DeviceAuthenticationError("Device credential is invalid");
		}

		return {
			type: "device",
			deviceId: credential.deviceId,
			credentialId: credential.id,
		};
	}

	async rotate(
		deviceId: string,
		currentCredentialId: string,
		overlapUntil: Date,
		newExpiresAt: Date | null = null,
	): Promise<IssuedDeviceCredential> {
		const createdAt = this.now();
		if (overlapUntil <= createdAt) {
			throw new RangeError("Rotation overlap must end in the future");
		}
		if (newExpiresAt && newExpiresAt <= createdAt) {
			throw new RangeError("Device credential expiry must be in the future");
		}

		const keyPrefix = encode(9);
		const secret = encode(32);
		const stored = await this.credentials.rotate(
			currentCredentialId,
			overlapUntil,
			{
				deviceId,
				keyPrefix,
				secretHash: await hashSecret(secret),
				expiresAt: newExpiresAt,
				createdAt,
			},
		);
		return {
			id: stored.id,
			key: `${KEY_PREFIX}_${keyPrefix}_${secret}`,
			expiresAt: newExpiresAt,
		};
	}

	async revoke(credentialId: string): Promise<boolean> {
		return this.credentials.revoke(credentialId, this.now());
	}
}
