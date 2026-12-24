// Uploads pictures through the real files API (create upload, PUT to the pre-signed URL, complete, wait until processed)
// and attaches them where the apps read them: a business or vendor cover and gallery, an event cover. Used by the demo
// seed (tools/demo/seed-demo.mjs); e2e and load tests can reuse it. Local and staging stacks only, like the rest of the kit.
import { readFileSync } from "node:fs";
import { api, ApiError, sleep } from "./api.mjs";
import { config } from "./env.mjs";

const TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };

/**
 * Uploads one image file into an organization's workspace and waits until it is processed (scanned, re-encoded, with
 * its public variants). `purpose` is COVER, GALLERY, LOGO or EVENT_MEDIA. Returns the READY file (id, url, variants).
 */
export async function uploadImage(orgId, token, path, purpose, { timeoutMs = 60_000 } = {}) {
  const bytes = readFileSync(path);
  const extension = path.split(".").pop().toLowerCase();
  const contentType = TYPES[extension];
  if (!contentType) throw new Error(`Not a JPEG or PNG file: ${path}`);
  const started = await api(
    "POST",
    `/v1/orgs/${orgId}/files`,
    {
      purpose,
      contentType,
      sizeBytes: bytes.length,
      fileName: path.split("/").pop(),
    },
    token,
  );
  const { url, method, headers } = started.upload;
  const put = await fetch(url, { method, headers, body: bytes });
  if (!put.ok)
    throw new Error(`Upload of ${path} to storage failed: ${put.status} ${await put.text()}`);
  let file = await api(
    "POST",
    `/v1/orgs/${orgId}/files/${started.file.id}/complete`,
    undefined,
    token,
  );
  const deadline = Date.now() + timeoutMs;
  while (file.status !== "READY") {
    if (file.status === "REJECTED") throw new Error(`The API rejected ${path}`);
    if (Date.now() > deadline)
      throw new Error(`${path} was not processed in ${timeoutMs} ms (${file.status})`);
    await sleep(500);
    file = await api("GET", `/v1/orgs/${orgId}/files/${file.id}`, undefined, token);
  }
  return file;
}

/** The business or vendor's cover (what search, the venue page and the vendor card show first). */
export async function setOrgCover(orgId, token, path) {
  const file = await uploadImage(orgId, token, path, "COVER");
  // The organization profile is guarded by If-Match: read its ETag first.
  const headers = { Authorization: `Bearer ${token}` };
  const current = await fetch(`${config.api}/v1/orgs/${orgId}`, { headers });
  if (!current.ok)
    throw new ApiError("GET", `/v1/orgs/${orgId}`, current.status, await current.text());
  const patch = await fetch(`${config.api}/v1/orgs/${orgId}`, {
    method: "PATCH",
    headers: {
      ...headers,
      "Content-Type": "application/merge-patch+json",
      "If-Match": current.headers.get("etag"),
    },
    body: JSON.stringify({ coverFileId: file.id }),
  });
  if (!patch.ok) throw new ApiError("PATCH", `/v1/orgs/${orgId}`, patch.status, await patch.text());
  return file;
}

/**
 * Adds pictures to the gallery of the organization. `alt` is `{ en, am }`, given for every picture. Each item is a
 * [path, alt] pair, in the order they should appear.
 */
export async function addGallery(orgId, token, items) {
  const added = [];
  for (const [index, [path, alt]] of items.entries()) {
    const file = await uploadImage(orgId, token, path, "GALLERY");
    await api(
      "POST",
      `/v1/orgs/${orgId}/gallery`,
      { fileId: file.id, altText: alt, sortOrder: index },
      token,
    );
    added.push(file);
  }
  return added;
}

/** An event's cover picture, with its alt text in both languages. Set it before the event is submitted. */
export async function setEventCover(orgId, token, eventId, path, alt) {
  const file = await uploadImage(orgId, token, path, "EVENT_MEDIA");
  await api(
    "PUT",
    `/v1/orgs/${orgId}/events/${eventId}/cover`,
    { fileId: file.id, altText: alt },
    token,
  );
  return file;
}
