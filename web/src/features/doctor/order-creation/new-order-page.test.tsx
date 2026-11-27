import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiClient } from "../../../api/client";
import { NewOrderPage } from "./new-order-page";

const useApiClient = vi.fn<() => ApiClient>();
vi.mock("../../../api/api-provider", () => ({
	useApiClient: () => useApiClient(),
}));

const fetchImpl = vi.fn<typeof fetch>();
const intake = {
	patientId: "P-0001",
	history: [
		{
			id: "order-previous",
			testId: "T-0001",
			status: "COMPLETED",
			orderedAt: "2026-11-20T12:00:00Z",
			latestOutcome: "COMPLETE",
		},
	],
};
function renderPage() {
	const onCreated = vi.fn();
	render(
		<MemoryRouter>
			<QueryClientProvider client={new QueryClient()}>
				<NewOrderPage
					onCreated={onCreated}
					sources={[
						{ code: "HOSPITAL_A", name: "Hospital A" },
						{ code: "HOSPITAL_B", name: "Hospital B" },
					]}
				/>
			</QueryClientProvider>
		</MemoryRouter>,
	);
	return onCreated;
}

async function fillIdentity(branch = "HOSPITAL_A") {
	const user = userEvent.setup();
	await user.selectOptions(screen.getByLabelText("Hospital branch"), branch);
	await user.type(screen.getByLabelText("T.C. identity number"), "00000000001");
	fireEvent.change(screen.getByLabelText("Date of birth"), {
		target: { value: "1990-01-01" },
	});
	return user;
}

beforeEach(() => {
	fetchImpl.mockReset();
	fetchImpl.mockImplementation(async (url) =>
		String(url).endsWith("/v1/patients/intake")
			? new Response(JSON.stringify(intake))
			: new Response(
					JSON.stringify({ id: "created-order", testId: "T-0002" }),
					{ status: 201 },
				),
	);
	useApiClient.mockReturnValue(
		new ApiClient({
			baseUrl: "http://api.test",
			getAccessToken: async () => "doctor-token",
			fetchImpl,
		}),
	);
});

it("requires intake details before sending", async () => {
	renderPage();
	expect(screen.getByLabelText("Hospital branch")).toHaveValue("HOSPITAL_A");
	await userEvent.click(
		screen.getByRole("button", { name: "Find or register patient" }),
	);
	expect(screen.getByRole("alert")).toHaveTextContent(
		"Enter an 11-digit TC number and a date of birth.",
	);
	expect(fetchImpl).not.toHaveBeenCalled();
	expect(
		screen.queryByRole("button", { name: "Create test" }),
	).not.toBeInTheDocument();
});

it("shows a registered patient and their history before creating the test", async () => {
	const onCreated = renderPage();
	const user = await fillIdentity("HOSPITAL_B");
	await user.click(
		screen.getByRole("button", { name: "Find or register patient" }),
	);
	expect(await screen.findByRole("link", { name: "T-0001" })).toHaveAttribute(
		"href",
		"/doctor/orders/order-previous",
	);
	expect(screen.getAllByText("P-0001")).toHaveLength(2);
	await user.click(screen.getByRole("radio", { name: "Urgent" }));
	await user.click(screen.getByRole("button", { name: "Create test" }));
	await waitFor(() => expect(onCreated).toHaveBeenCalledWith("created-order"));
	expect(fetchImpl).toHaveBeenCalledTimes(2);
	const [, request] = fetchImpl.mock.calls[1];
	expect(JSON.parse(request?.body as string)).toEqual({
		sourceCode: "HOSPITAL_B",
		tcNumber: "00000000001",
		dateOfBirth: "1990-01-01",
		externalPatientId: "P-0001",
		priority: "URGENT",
	});
	expect((request?.headers as Headers).get("Idempotency-Key")).toMatch(
		/^[0-9a-f-]{36}$/,
	);
});

it("clears identity and test history when changing patient", async () => {
	renderPage();
	const user = await fillIdentity();
	await user.click(
		screen.getByRole("button", { name: "Find or register patient" }),
	);
	await user.click(
		await screen.findByRole("button", { name: "Change patient" }),
	);
	expect(screen.getByLabelText("T.C. identity number")).toHaveValue("");
	expect(
		screen.queryByRole("link", { name: "T-0001" }),
	).not.toBeInTheDocument();
});

it("keeps one submission in flight and reuses its key after a temporary failure", async () => {
	renderPage();
	const user = await fillIdentity();
	await user.click(
		screen.getByRole("button", { name: "Find or register patient" }),
	);
	const create = await screen.findByRole("button", { name: "Create test" });
	let finish: (result: Response) => void = () => {};
	fetchImpl.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			}),
	);
	await user.click(create);
	expect(screen.getByRole("button", { name: "Creating…" })).toBeDisabled();
	fireEvent.click(create);
	expect(fetchImpl).toHaveBeenCalledTimes(2);
	finish(
		new Response(
			JSON.stringify({ code: "TEMPORARY", message: "Try again shortly." }),
			{ status: 503 },
		),
	);
	await screen.findByText("Try again shortly.");
	await user.click(screen.getByRole("button", { name: "Create test" }));
	await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(3));
	const first = fetchImpl.mock.calls[1][1]?.headers as Headers;
	const retry = fetchImpl.mock.calls[2][1]?.headers as Headers;
	expect(retry.get("Idempotency-Key")).toBe(first.get("Idempotency-Key"));
});
