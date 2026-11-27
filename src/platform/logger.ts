export const LOGGER_REDACT_PATHS = [
	"req.headers.authorization",
	"req.headers.x-device-key",
	"req.headers.x-integration-key",
	"req.body.tcNumber",
	"req.body.dateOfBirth",
	"tcNumber",
	"dateOfBirth",
	"authorization",
	"deviceKey",
	"integrationKey",
	"secret",
	"key",
] as const;

export function createLoggerOptions(level: string) {
	return {
		level,
		redact: {
			paths: [...LOGGER_REDACT_PATHS],
			censor: "[REDACTED]",
		},
	};
}
