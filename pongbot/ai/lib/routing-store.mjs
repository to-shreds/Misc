import { get, put, BlobNotFoundError, BlobPreconditionFailedError } from "@vercel/blob";
import { makeRouting, RoutingError } from "./routing.mjs";

const PATH = "routing/production-v1.json";
const access = "private";

// The body and the compare-and-swap ETag must be obtained from the same
// consistent read. Comparing a separately fetched head() to get() rejects
// valid state whenever their versions differ (observed in production).
export function createBlobRoutingStore(token, sdk = {get, put}) {
  return {
    async read() {
      let blob;
      try {
        blob = await sdk.get(PATH, { access, token, useCache: false, abortSignal: AbortSignal.timeout(3500) });
      } catch (error) {
        if (error instanceof BlobNotFoundError) return null;
        throw error;
      }
      if (blob === null) return null;
      const etag = blob?.blob?.etag;
      if (!blob?.stream || typeof etag !== "string" || !etag.trim() || blob.statusCode !== 200) {
        throw new RoutingError("storage_invalid");
      }
      return { state: await new Response(blob.stream).json(), etag };
    },
    async write(state, etag) {
      try {
        await sdk.put(PATH, JSON.stringify(state), { access, token, addRandomSuffix: false,
          allowOverwrite: !!etag, ...(etag ? { ifMatch: etag } : {}),
          contentType: "application/json", cacheControlMaxAge: 60, abortSignal: AbortSignal.timeout(2500) });
        return true;
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError || (!etag && /already exists/i.test(error?.message ?? ""))) return false;
        throw error;
      }
    },
  };
}

export function productionRouting(env = process.env) {
  if (env.VERCEL_ENV !== "production" || !env.BLOB_READ_WRITE_TOKEN) throw new RoutingError("storage_not_configured");
  return makeRouting({env, store:createBlobRoutingStore(env.BLOB_READ_WRITE_TOKEN)});
}
