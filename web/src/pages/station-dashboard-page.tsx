import { StationOrdersWorklist } from "../features/station/worklist/station-orders-worklist";

export function StationDashboardPage() {
	return (
		<section className="station-dashboard">
			<div className="page-title-band">
				<div className="page-title-row">
					<h1 className="page-title">Testing station</h1>
					<span className="station-polling-note" role="status">
						Updates every 15 seconds while active
					</span>
				</div>
				<p className="page-context">
					Review the operational queue, then complete each required station
					step.
				</p>
			</div>
			<StationOrdersWorklist />
		</section>
	);
}
