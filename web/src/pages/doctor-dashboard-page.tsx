import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useApiClient } from "../api/api-provider";
import type { paths } from "../api/generated/schema";

type TestOrder =
	paths["/v1/orders"]["get"]["responses"][200]["content"]["application/json"]["items"][number];

const statuses: Record<TestOrder["status"], string> = {
	REQUESTED: "Waiting for Testing Station",
	IN_PROGRESS: "In progress",
	COMPLETED: "Completed",
	PARTIAL: "Partial result",
	FAILED: "Failed",
	CANCELLED: "Cancelled",
	CLOSED: "Closed",
};
const dateFormatter = new Intl.DateTimeFormat(undefined, {
	month: "short",
	day: "numeric",
	year: "numeric",
});
const testName = (test: TestOrder) =>
	test.testId ?? test.externalOrderId ?? "Open test";

export function DoctorDashboardPage() {
	const client = useApiClient();
	const query = useQuery({
		queryKey: ["doctor-orders", "dashboard"],
		queryFn: () =>
			client.request("get", "/v1/orders", { query: { limit: 12 } }),
		refetchInterval: 30_000,
	});
	const tests = query.data?.items ?? [];
	const results = tests
		.filter((test) => test.resultAvailability === "CURRENT")
		.slice(0, 3);

	return (
		<section className="doctor-dashboard">
			<header className="doctor-dashboard-heading">
				<h1 className="page-title">Doctor dashboard</h1>
				<Link className="btn btn-primary" to="/doctor/orders/new">
					New test
				</Link>
			</header>

			{query.isPending && (
				<p role="status" className="dashboard-feedback">
					Loading tests…
				</p>
			)}
			{query.isError && !query.data && (
				<div className="dashboard-feedback" role="alert">
					<p>Could not load tests.</p>
					<button
						className="btn btn-secondary btn-sm"
						type="button"
						onClick={() => void query.refetch()}
					>
						Try again
					</button>
				</div>
			)}

			{query.data && (
				<div className="doctor-dashboard-grid">
					<section
						className="dashboard-panel"
						aria-labelledby="dashboard-tests-title"
					>
						<header className="dashboard-panel-heading">
							<h2 id="dashboard-tests-title">Recent tests</h2>
							<Link to="/doctor/orders">View all tests</Link>
						</header>
						{tests.length ? (
							<ul className="dashboard-test-list">
								{tests.slice(0, 6).map((test) => (
									<li key={test.id}>
										<Link to={`/doctor/orders/${test.id}`}>
											{testName(test)}
										</Link>
										<span data-status={test.status}>
											{statuses[test.status]}
										</span>
										<time dateTime={test.orderedAt}>
											{dateFormatter.format(new Date(test.orderedAt))}
										</time>
									</li>
								))}
							</ul>
						) : (
							<p className="dashboard-feedback">
								Tests will appear here after you create them.
							</p>
						)}
					</section>
					<section
						className="dashboard-panel"
						aria-labelledby="dashboard-results-title"
					>
						<header className="dashboard-panel-heading">
							<h2 id="dashboard-results-title">Recent results</h2>
						</header>
						{results.length ? (
							<ul className="dashboard-results-list">
								{results.map((test) => (
									<li key={test.id}>
										<Link to={`/doctor/orders/${test.id}/results`}>
											Results for {testName(test)}
										</Link>
										<span>
											{test.latestOutcome === "PARTIAL"
												? "Partial result"
												: "Result available"}
										</span>
									</li>
								))}
							</ul>
						) : (
							<p className="dashboard-feedback">
								Results from recent tests will appear here once available.
							</p>
						)}
					</section>
				</div>
			)}
		</section>
	);
}
