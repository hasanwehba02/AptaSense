import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClient } from "../../../api/client";
import { NewOrderPage } from "./new-order-page";

const useApiClient = vi.fn<() => ApiClient>();
vi.mock("../../../api/api-provider", () => ({
	useApiClient: () => useApiClient(),
}));

const order = { id: "order-123" };
let fetchImpl: ReturnType<typeof vi.fn>;

function renderPage(onCreated = vi.fn()) {
	const queryClient = new QueryClient({
		defaultOptions: { mutations: { retry: false } },
	});
	render(
		<QueryClientProvider client={queryClient}>
			<NewOrderPage onCreated={onCreated} />
		</QueryClientProvider>,
	);
	return onCreated;
}

async function fillRequiredFields() {
	const user = userEvent.setup();
	await user.type(
		screen.getByLabelText("Integration source code"),
		"HOSPITAL_A",
	);
	await user.type(screen.getByLabelText("Patient identifier"), "patient-123");
	return user;
}

describe("NewOrderPage", () => {
	beforeEach(() => {
		fetchImpl = vi
			.fn()
			.mockResolvedValue(new Response(JSON.stringify(order), { status: 201 }));
		useApiClient.mockReturnValue(
			new ApiClient({
				baseUrl: "http://api.test",
				getAccessToken: async () => "doctor-token",
				fetchImpl: fetchImpl as unknown as typeof fetch,
			}),
		);
	});

	it("validates required fields before sending", async () => {
		renderPage();
		await userEvent.click(screen.getByRole("button", { name: "Create order" }));
		expect(screen.getByRole("alert")).toHaveTextContent(
			"Source code and patient identifier are required.",
		);
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it("keeps routine priority while entering order identifiers", async () => {
		renderPage();
		const user = await fillRequiredFields();
		await user.type(
			screen.getByLabelText("External order ID (optional)"),
			"ref-456",
		);

		expect(screen.getByRole("radio", { name: /routine/i })).toBeChecked();
		expect(screen.getByRole("radio", { name: /urgent/i })).not.toBeChecked();
	});

	it("creates an urgent order with the typed body and an idempotency key", async () => {
		const onCreated = renderPage();
		const user = await fillRequiredFields();
		await user.type(
			screen.getByLabelText("External order ID (optional)"),
			"ref-456",
		);
		await user.click(screen.getByRole("radio", { name: /urgent/i }));
		await user.click(screen.getByRole("button", { name: "Create order" }));
		await waitFor(() => expect(onCreated).toHaveBeenCalledWith("order-123"));
		expect(fetchImpl).toHaveBeenCalledOnce();
		const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
		expect(url).toBe("http://api.test/v1/orders");
		expect(init.method).toBe("POST");
		expect(JSON.parse(init.body as string)).toEqual({
			sourceCode: "HOSPITAL_A",
			externalPatientId: "patient-123",
			externalOrderId: "ref-456",
			priority: "URGENT",
		});
		const headers = init.headers as Headers;
		expect(headers.get("Authorization")).toBe("Bearer doctor-token");
		expect(headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
	});

	it("blocks duplicate submission while the request is in flight", async () => {
		let finish: (response: Response) => void = () => {};
		fetchImpl.mockImplementationOnce(
			() =>
				new Promise<Response>((resolve) => {
					finish = resolve;
				}),
		);
		renderPage();
		const user = await fillRequiredFields();
		await user.click(screen.getByRole("button", { name: "Create order" }));
		await waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
		expect(screen.getByRole("button", { name: "Creating…" })).toBeDisabled();
		finish(new Response(JSON.stringify(order), { status: 201 }));
		await waitFor(() =>
			expect(
				screen.getByRole("button", { name: "Create order" }),
			).toBeDisabled(),
		);
		expect(fetchImpl).toHaveBeenCalledOnce();
	});

	it("shows API errors and reuses the key when retrying the same values", async () => {
		fetchImpl
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						code: "INTEGRATION_UNAVAILABLE",
						message: "Try later",
					}),
					{
						status: 503,
					},
				),
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify(order), { status: 201 }),
			);
		renderPage();
		const user = await fillRequiredFields();
		await user.click(screen.getByRole("button", { name: "Create order" }));
		await screen.findByText("INTEGRATION_UNAVAILABLE: Try later");
		await user.click(screen.getByRole("button", { name: "Create order" }));
		await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
		const firstHeaders = fetchImpl.mock.calls[0]?.[1]?.headers as Headers;
		const secondHeaders = fetchImpl.mock.calls[1]?.[1]?.headers as Headers;
		expect(secondHeaders.get("Idempotency-Key")).toBe(
			firstHeaders.get("Idempotency-Key"),
		);
	});
});
