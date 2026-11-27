import { StationOrdersWorklist } from "../features/station/worklist/station-orders-worklist";

export function StationDashboardPage() {
	return (
		<section className="station-dashboard">
			<div className="page-title-band dashboard-intro">
				<div className="page-title-row">
					<h1 className="page-title">Station queue</h1>
					<span className="station-polling-note" role="status">
						Updates every 15 seconds while active
					</span>
				</div>
				<p className="page-context">
					Open a test to verify the patient, prepare the sample, or run the
					reader.
				</p>
			</div>
			<StationOrdersWorklist />
		</section>
	);
}
