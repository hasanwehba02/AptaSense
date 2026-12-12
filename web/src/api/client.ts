import type { paths } from "./generated/schema";

export type HttpMethod = "delete" | "get" | "patch" | "post" | "put";
export type PathForMethod<Method extends HttpMethod> = {
	[Path in keyof paths]: Method extends keyof paths[Path] ? Path : never;
}[keyof paths];

type JsonResponse<Response> = Response extends {
	content: { "application/json": infer Body };
}
	? Body
	: never;

type SuccessResponse<Responses> = Responses extends object
	? Responses[Extract<keyof Responses, 200 | 201 | 202 | 204>]
	: never;

export type ApiResponse<
	Method extends HttpMethod,
	Path extends PathForMethod<Method>,
> = paths[Path][Method] extends { responses: infer Responses }
	? JsonResponse<SuccessResponse<Responses>>
	: never;

export class ApiError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
	) {
		super(message);
		this.name = "ApiError";
	}
}

export const isApiError = (error: unknown): error is ApiError =>
	error instanceof ApiError;

type ApiErrorBody = { code?: unknown; message?: unknown };

const readError = async (response: Response): Promise<ApiError> => {
	const fallback = `Request failed with status ${response.status}`;

	try {
		const body = (await response.json()) as ApiErrorBody;
		return new ApiError(
			response.status,
			typeof body.code === "string" ? body.code : "REQUEST_FAILED",
			typeof body.message === "string" ? body.message : fallback,
		);
	} catch {
		return new ApiError(response.status, "REQUEST_FAILED", fallback);
	}
};

export type ApiClientOptions = {
	baseUrl: string;
	getAccessToken: () => Promise<string | null>;
	onUnauthorized?: (token: string | null) => void | Promise<void>;
	fetchImpl?: typeof fetch;
};

type ApiQuery =
	| URLSearchParams
	| Record<string, string | number | boolean | undefined>;

export class ApiClient {
	private readonly fetchImpl: typeof fetch;

	constructor(private readonly options: ApiClientOptions) {
		// Browser fetch requires Window as its receiver. Keep the global call bound
		// while retaining the injectable function used by tests.
		this.fetchImpl =
			options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
	}

	async request<Method extends HttpMethod, Path extends PathForMethod<Method>>(
		method: Method,
		path: Path,
		init: Omit<RequestInit, "body" | "headers" | "method"> & {
			body?: BodyInit | null;
			headers?: HeadersInit;
			query?: ApiQuery;
		} = {},
	): Promise<ApiResponse<Method, Path>> {
		const { query, ...requestInit } = init;
		const token = await this.options.getAccessToken();
		const headers = new Headers(init.headers);
		const queryString =
			query instanceof URLSearchParams
				? query.toString()
				: query
					? new URLSearchParams(
							Object.entries(query)
								.filter(([, value]) => value !== undefined)
								.map(([key, value]) => [key, String(value)]),
						).toString()
					: "";
		const url = `${this.options.baseUrl}${path}${queryString ? `?${queryString}` : ""}`;

		if (token) {
			headers.set("Authorization", `Bearer ${token}`);
		}

		const response = await this.fetchImpl(url, {
			...requestInit,
			method: method.toUpperCase(),
			headers,
		});

		if (!response.ok) {
			const error = await readError(response);
			if (error.status === 401) {
				try {
					await this.options.onUnauthorized?.(token);
				} catch {
					// The server's 401 remains the actionable error if local sign-out also fails.
				}
			}
			throw error;
		}

		if (response.status === 204) {
			return undefined as ApiResponse<Method, Path>;
		}

		return (await response.json()) as ApiResponse<Method, Path>;
	}

	async requestPath<
		Method extends HttpMethod,
		Path extends PathForMethod<Method>,
	>(
		method: Method,
		path: Path,
		parameters: Record<string, string>,
		init: Omit<RequestInit, "body" | "headers" | "method"> & {
			body?: BodyInit | null;
			headers?: HeadersInit;
			query?: ApiQuery;
		} = {},
	): Promise<ApiResponse<Method, Path>> {
		const resolvedPath = Object.entries(parameters).reduce(
			(current, [key, value]) =>
				current.replace(`{${key}}`, encodeURIComponent(value)),
			String(path),
		);
		return this.request(method, resolvedPath as Path, init);
	}
}
