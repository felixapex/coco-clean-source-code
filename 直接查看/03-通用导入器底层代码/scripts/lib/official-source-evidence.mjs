function withoutFragment(value) {
  const url = new URL(value);
  url.hash = '';
  return url;
}

function documentIdentity(url) {
  return `${url.origin}${url.pathname}`;
}

export function requireOfficialDocument(expected, requiredOrigin, capture, options = {}) {
  const fail = () => { throw Error('Official document identity/status failed for ' + expected); };
  let requested;
  let clientUrls;
  let mainDocumentUrl;
  try {
    requested = withoutFragment(expected);
    clientUrls = [
      withoutFragment(capture.sourceUrl),
      withoutFragment(capture.metadata?.url),
    ];
    mainDocumentUrl = withoutFragment(capture.metadata?.mainDocument?.url);
  } catch {
    return fail();
  }
  const officialUrl = (url) => url.protocol === 'https:'
    && url.origin === requiredOrigin
    && !url.username
    && !url.password;
  const finalUrl = mainDocumentUrl.href;
  const finalDocumentIdentity = documentIdentity(mainDocumentUrl);
  if (!officialUrl(requested)
    || !officialUrl(mainDocumentUrl)
    || clientUrls.some((url) => !officialUrl(url) || documentIdentity(url) !== finalDocumentIdentity)
    || (options.allowSameOriginRedirect !== true && finalUrl !== requested.href)
    || (options.allowedPathPrefix && !mainDocumentUrl.pathname.startsWith(options.allowedPathPrefix))
    || capture.metadata?.navigationStatus !== 200
    || capture.metadata?.mainDocument?.status !== 200
    || capture.metadata?.mainDocument?.mime !== 'text/html') {
    return fail();
  }
  return {
    requestedUrl: requested.href,
    finalUrl,
    redirected: finalUrl !== requested.href,
  };
}
