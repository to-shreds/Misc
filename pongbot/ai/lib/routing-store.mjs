import { get, head, put, BlobNotFoundError, BlobPreconditionFailedError } from "@vercel/blob";
import { makeRouting, RoutingError } from "./routing.mjs";

const PATH = "routing/production-v1.json";
const access = "private";

export function productionRouting(env = process.env) {
  if (env.VERCEL_ENV !== "production" || !env.BLOB_READ_WRITE_TOKEN) throw new RoutingError("storage_not_configured");
  const token = env.BLOB_READ_WRITE_TOKEN;
  return makeRouting({ env, store: {
    async read() {
      // The metadata ETag prevents a cached body from silently becoming active again.
      let metadata;
      try { metadata = await head(PATH, { token, abortSignal: AbortSignal.timeout(2000) }); }
      catch (error) { if (error instanceof BlobNotFoundError) return null; throw error; }
      const blob = await get(PATH, { access, token, useCache: false, abortSignal: AbortSignal.timeout(2500) });
      if (!blob?.stream || blob.blob.etag !== metadata.etag) throw new RoutingError("storage_version_pending");
      return { state: await new Response(blob.stream).json(), etag: metadata.etag };
    },
    async write(state, etag) {
      try {
        await put(PATH, JSON.stringify(state), { access, token, addRandomSuffix: false,
          allowOverwrite: !!etag, ...(etag ? { ifMatch: etag } : {}),
          contentType: "application/json", cacheControlMaxAge: 60, abortSignal: AbortSignal.timeout(2500) });
        return true;
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError || (!etag && /already exists/i.test(error?.message ?? ""))) return false;
        throw error;
      }
    },
  } });
}
