import {
  buildCookieQueryDetails,
  buildCookieWriteDetails,
  cookieKey,
  sameCookie,
  validateCookie,
} from "../domain/cookies.js";

export function getCookies(api, storeId, filter) {
  return api.cookies.getAll(buildCookieQueryDetails(storeId, filter));
}

async function currentCookie(api, cookie) {
  const { storeId, domain, path, name, firstPartyDomain, partitionKey } = cookie;
  const candidates = await api.cookies.getAll({ storeId, domain, path, name, firstPartyDomain, partitionKey });
  const key = cookieKey(cookie);
  return candidates.find((candidate) => cookieKey(candidate) === key);
}

export async function saveCookie(api, cookie, previous) {
  const issue = validateCookie(cookie);
  if (issue) return issue;
  try {
    const current = await currentCookie(api, cookie);
    if (previous && !sameCookie(current, previous)) return "Cookie changed. Refresh and try again.";
    if (!previous && current) return "This cookie already exists. Edit it instead.";
    // The returned cookie may be another match for this URL and name.
    await api.cookies.set(buildCookieWriteDetails(cookie));
    const saved = await currentCookie(api, cookie);
    if (!sameCookie(saved, cookie)) return "Firefox did not save the requested attributes. Refresh to check.";
    return "";
  } catch {
    // Firefox may include the value in its error message.
    return "Firefox could not save this cookie. Check its attributes and site permissions.";
  }
}

export async function deleteCookies(api, storeId, entries) {
  const results = [];
  for (const { cookie } of entries) {
    try {
      if (cookie.storeId !== storeId) {
        results.push("failed");
        continue;
      }
      const current = await currentCookie(api, cookie);
      if (!sameCookie(current, cookie)) {
        results.push(current ? "changed" : "missing");
        continue;
      }
      await api.cookies.set(buildCookieWriteDetails(cookie, true));
      results.push(await currentCookie(api, cookie) ? "failed" : "deleted");
    } catch {
      results.push("failed");
    }
  }
  return results;
}
