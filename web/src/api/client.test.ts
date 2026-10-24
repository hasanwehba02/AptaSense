import { describe, expect, it, vi } from "vitest";
import { ApiClient, ApiError, isApiError } from "./client";

describe("ApiClient", () => {
	it("injects the current bearer token", async () => {
		const fetchImpl = vi.fn().mockResolvedValue(
			new Response(JSON.stringify({ status: "ok" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			}),
		);
		const client = new ApiClient({
			baseUrl: "http://api.test",
			getAccessToken: async () => "token-123",
			fetchImpl,
		});

		await client.request("get", "/health");

		expect(fetchImpl).toHaveBeenCalledWith(
			"http://api.test/health",
			expect.objectContaining({
				headers: expect.objectContaining({ get: expect.any(Function) }),
				method: "GET",
			}),
		);
		const headers = fetchImpl.mock.calls[0]?.[1]?.headers as Headers;
		expect(headers.get("Authorization")).toBe("Bearer token-123");
	});

	it("calls the browser global fetch with its required receiver", async () => {
		const originalFetch = globalThis.fetch;
		const browserFetch = vi.fn(function (
			this: typeof globalThis,
			..._args: Parameters<typeof fetch>
		) {
			if (this !== globalThis) throw new TypeError("Illegal invocation");
			return Promise.resolve(
				new Response(JSON.stringify({ status: "ok" }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
			);
		});
		vi.stubGlobal("fetch", browserFetch);

		try {
			const client = new ApiClient({
				baseUrl: "http://api.test",
				getAccessToken: async () => null,
			});

			await client.request("get", "/health");
			expect(browserFetch).toHaveBeenCalledOnce();
		} finally {
			vi.stubGlobal("fetch", originalFetch);
		}
	});

	it("normalizes forbidden and unauthorized API errors", async () => {
		const onUnauthorized = vi.fn();
		const responses = [
			new Response(
				JSON.stringify({ code: "UNAUTHENTICATED", message: "Expired" }),
				{ status: 401 },
			),
			new Response(JSON.stringify({ code: "FORBIDDEN", message: "Denied" }), {
				status: 403,
			}),
		];
		const client = new ApiClient({
			baseUrl: "http://api.test",
			getAccessToken: async () => null,
			onUnauthorized,
			fetchImpl: vi.fn().mockImplementation(async () => responses.shift()),
		});

		await expect(client.request("get", "/health")).rejects.toMatchObject({
			status: 401,
			code: "UNAUTHENTICATED",
			message: "Expired",
		});
		await expect(client.request("get", "/health")).rejects.toMatchObject({
			status: 403,
			code: "FORBIDDEN",
			message: "Denied",
		});
		expect(onUnauthorized).toHaveBeenCalledOnce();

		const error = new ApiError(403, "FORBIDDEN", "Denied");
		expect(isApiError(error)).toBe(true);
	});

	it("preserves the API error when local sign-out fails", async () => {
		const client = new ApiClient({
			baseUrl: "http://api.test",
			getAccessToken: async () => "token-123",
			onUnauthorized: async () => {
				throw new Error("Offline");
			},
			fetchImpl: vi.fn().mockResolvedValue(
				new Response(
					JSON.stringify({ code: "UNAUTHENTICATED", message: "Expired" }),
					{
						status: 401,
					},
				),
			),
		});

		await expect(client.request("get", "/health")).rejects.toMatchObject({
			status: 401,
			code: "UNAUTHENTICATED",
		});
	});
});
