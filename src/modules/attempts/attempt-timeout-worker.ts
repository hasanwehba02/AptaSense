export interface AttemptTimeoutRepository {
	timeoutOverdue(now: Date, batchSize: number): Promise<number>;
}

export interface TimeoutWorkerLogger {
	info(fields: Record<string, unknown>, message: string): void;
	error(fields: Record<string, unknown>, message: string): void;
}

export class AttemptTimeoutWorker {
	private timer: NodeJS.Timeout | undefined;
	private running = false;
	private stopping = false;

	constructor(
		private readonly repository: AttemptTimeoutRepository,
		private readonly intervalMs: number,
		private readonly batchSize: number,
		private readonly logger: TimeoutWorkerLogger,
		private readonly now: () => Date = () => new Date(),
	) {}

	async runOnce(): Promise<number> {
		if (this.running) return 0;
		this.running = true;
		try {
			const count = await this.repository.timeoutOverdue(
				this.now(),
				this.batchSize,
			);
			if (count > 0) this.logger.info({ count }, "timed out overdue attempts");
			return count;
		} finally {
			this.running = false;
		}
	}

	start(): void {
		if (this.timer || this.stopping) return;
		const tick = async () => {
			try {
				await this.runOnce();
			} catch (error) {
				this.logger.error({ error }, "attempt timeout scan failed");
			} finally {
				if (!this.stopping) this.timer = setTimeout(tick, this.intervalMs);
			}
		};
		this.timer = setTimeout(tick, 0);
	}

	async stop(): Promise<void> {
		this.stopping = true;
		if (this.timer) clearTimeout(this.timer);
		this.timer = undefined;
		while (this.running) await new Promise((resolve) => setTimeout(resolve, 5));
	}
}
