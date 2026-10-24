import { Pool } from "pg";
import {
	assertLocalProvisioningEnvironment,
	LocalProvisioningError,
	parseLocalIdentityArguments,
	provisionLocalIdentity,
} from "../src/modules/auth/local-identity-provisioning.js";

try {
	const databaseUrl = assertLocalProvisioningEnvironment(process.env);
	const input = parseLocalIdentityArguments(process.argv.slice(2));
	const pool = new Pool({ connectionString: databaseUrl, max: 1 });
	try {
		const result = await provisionLocalIdentity(pool, input);
		console.log(
			`Synthetic ${result.role} identity ${result.replayed ? "already provisioned" : "provisioned"} for ${result.sourceCode}.`,
		);
	} finally {
		await pool.end();
	}
} catch (error) {
	console.error(
		error instanceof LocalProvisioningError
			? error.message
			: "Local identity provisioning failed",
	);
	process.exitCode = 1;
}
