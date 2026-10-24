import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	DeviceAuthenticationError,
	DeviceCredentialService,
	type DeviceCredentialRepository,
	type NewDeviceCredential,
	type StoredDeviceCredential,
} from "../../src/modules/auth/device-credentials.js";

class MemoryCredentials implements DeviceCredentialRepository {
	readonly rows = new Map<string, StoredDeviceCredential>();
	private nextId = 1;

	async create(input: NewDeviceCredential): Promise<{ id: string }> {
		const id = `credential-${this.nextId++}`;
		this.rows.set(input.keyPrefix, {
			id,
			deviceId: input.deviceId,
			deviceStatus: "ACTIVE",
			keyPrefix: input.keyPrefix,
			secretHash: input.secretHash,
			expiresAt: input.expiresAt,
			revokedAt: null,
		});
		return { id };
	}

	async findByPrefix(prefix: string): Promise<StoredDeviceCredential | null> {
		return this.rows.get(prefix) ?? null;
	}

	async rotate(
		currentCredentialId: string,
		currentExpiresAt: Date,
		input: NewDeviceCredential,
	): Promise<{ id: string }> {
		const current = [...this.rows.values()].find(
			(row) =>
				row.id === currentCredentialId && row.deviceId === input.deviceId,
		);
		if (!current) throw new Error("Current device credential is unavailable");
		current.expiresAt = currentExpiresAt;
		return this.create(input);
	}

	async revoke(credentialId: string, revokedAt: Date): Promise<boolean> {
		const current = [...this.rows.values()].find(
			(row) => row.id === credentialId,
		);
		if (!current || current.revokedAt) return false;
		current.revokedAt = revokedAt;
		return true;
	}
}

describe("device credentials", () => {
	it("returns plaintext once and stores only an Argon2id hash", async () => {
		const repository = new MemoryCredentials();
		const service = new DeviceCredentialService(repository);

		const issued = await service.issue("device-1");
		const stored = [...repository.rows.values()][0];

		assert.match(issued.key, /^rvd_[A-Za-z0-9_-]{12}_[A-Za-z0-9_-]{43}$/);
		assert.ok(stored);
		assert.match(stored.secretHash, /^\$argon2id\$/);
		assert.doesNotMatch(stored.secretHash, new RegExp(issued.key));
		assert.deepEqual(await service.authenticate(issued.key), {
			type: "device",
			deviceId: "device-1",
			credentialId: issued.id,
		});
	});

	it("allows rotation overlap, then expires the old key", async () => {
		let now = new Date("2026-10-17T10:00:00Z");
		const repository = new MemoryCredentials();
		const service = new DeviceCredentialService(repository, () => now);
		const oldCredential = await service.issue("device-1");
		const replacement = await service.rotate(
			"device-1",
			oldCredential.id,
			new Date("2026-10-17T10:05:00Z"),
		);

		await service.authenticate(oldCredential.key);
		await service.authenticate(replacement.key);
		now = new Date("2026-10-17T10:05:00Z");
		await assert.rejects(
			service.authenticate(oldCredential.key),
			DeviceAuthenticationError,
		);
		await service.authenticate(replacement.key);
	});

	it("rejects revoked, disabled-device, malformed, and human tokens", async () => {
		const repository = new MemoryCredentials();
		const service = new DeviceCredentialService(repository);
		const issued = await service.issue("device-1");

		assert.equal(await service.revoke(issued.id), true);
		await assert.rejects(
			service.authenticate(issued.key),
			DeviceAuthenticationError,
		);
		await assert.rejects(
			service.authenticate("eyJhbGciOiJFUzI1NiJ9.payload.signature"),
			DeviceAuthenticationError,
		);
		const disabled = await service.issue("device-2");
		const disabledRow = [...repository.rows.values()].find(
			(row) => row.id === disabled.id,
		);
		assert.ok(disabledRow);
		disabledRow.deviceStatus = "DISABLED";
		await assert.rejects(
			service.authenticate(disabled.key),
			DeviceAuthenticationError,
		);
	});
});
