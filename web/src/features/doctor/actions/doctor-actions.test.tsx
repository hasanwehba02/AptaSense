import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ClinicalNotes } from "./clinical-notes";
import { DoctorOrderActions } from "./doctor-order-actions";

describe("doctor action presentation", () => {
	it("shows notes and submits trimmed text while honoring disabled state", () => {
		const onAdd = vi.fn();
		render(
			<ClinicalNotes
				notes={[
					{
						id: "n1",
						authorId: "Dr. A",
						text: "Reviewed",
						createdAt: "2026-01-01T00:00:00Z",
					},
				]}
				onAdd={onAdd}
			/>,
		);
		expect(screen.getByText("Reviewed")).toBeTruthy();
		fireEvent.change(screen.getByLabelText("Add a note"), {
			target: { value: "  follow up  " },
		});
		fireEvent.click(screen.getByRole("button", { name: "Add note" }));
		expect(onAdd).toHaveBeenCalledWith("follow up", false);
	});

	it("passes API-required reasons and sample id through callbacks", () => {
		const onRetry = vi.fn();
		const onCancel = vi.fn();
		const onClose = vi.fn();
		render(
			<DoctorOrderActions
				retrySamples={[{ id: "sample-1", sampleCode: "S-1" }]}
				onRetry={onRetry}
				onCancel={onCancel}
				onClose={onClose}
			/>,
		);
		fireEvent.click(screen.getByText("Order actions"));
		fireEvent.change(screen.getByLabelText("Sample", { selector: "select" }), {
			target: { value: "sample-1" },
		});
		fireEvent.change(screen.getByLabelText("Retry reason"), {
			target: { value: "  repeat test " },
		});
		fireEvent.click(screen.getByRole("button", { name: "Retry sample" }));
		expect(onRetry).toHaveBeenCalledWith("sample-1", "repeat test");
		fireEvent.change(screen.getByLabelText("Cancel order reason"), {
			target: { value: "duplicate" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Cancel order" }));
		expect(onCancel).toHaveBeenCalledWith("duplicate");
		fireEvent.change(screen.getByLabelText("Close order reason"), {
			target: { value: "resolved" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Close order" }));
		expect(onClose).toHaveBeenCalledWith("resolved");
	});

	it("renders errors and disables controls when requested", () => {
		render(
			<DoctorOrderActions
				retrySamples={[{ id: "sample-1", sampleCode: "S-1" }]}
				disabled
				error="Not allowed"
				onRetry={vi.fn()}
				onCancel={vi.fn()}
				onClose={vi.fn()}
			/>,
		);
		fireEvent.click(screen.getByText("Order actions"));
		expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
		expect(screen.getByRole("button", { name: "Retry sample" })).toHaveProperty(
			"disabled",
			true,
		);
	});
});
