function normalizedHost(value) {
  return String(value || '').trim().toLowerCase().replace(/^www\./, '');
}

function extractHosts(content) {
  const hosts = new Set();
  for (const match of String(content || '').matchAll(/https?:\/\/[^\s'"`<>\\)]+/gi)) {
    try {
      hosts.add(normalizedHost(new URL(match[0]).hostname));
    } catch {
      // Malformed URL-like text is handled by token checks when relevant.
    }
  }
  return [...hosts];
}

function hostAllowed(host, allowedHosts) {
  return allowedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

function containsToken(content, tokens) {
  const haystack = String(content || '').toLowerCase();
  return tokens.some((token) => token && haystack.includes(token));
}

export function auditSourcePackageOrigin({
  siteFiles = [],
  genericFiles = [],
  fixtureFiles = [],
  expectedSite = {},
} = {}) {
  const allowedHosts = (expectedSite.allowedHosts || []).map(normalizedHost).filter(Boolean);
  const forbiddenTokens = (expectedSite.forbiddenTokens || []).map((value) => String(value).toLowerCase()).filter(Boolean);
  const neutralHosts = ['localhost', '127.0.0.1', 'example.com', 'example.test'];

  const foreignSiteFiles = siteFiles
    .filter(({ content }) => {
      if (containsToken(content, forbiddenTokens)) return true;
      return extractHosts(content).some((host) => !hostAllowed(host, [...allowedHosts, ...neutralHosts]));
    })
    .map(({ path }) => path)
    .sort();

  const customerHosts = [...allowedHosts, ...forbiddenTokens.filter((token) => token.includes('.'))];
  const customerSpecificGenericFiles = genericFiles
    .filter(({ content }) => containsToken(content, [...forbiddenTokens, ...customerHosts]))
    .map(({ path }) => path)
    .sort();

  return {
    version: 1,
    expectedSite: expectedSite.name || null,
    pass: foreignSiteFiles.length === 0 && customerSpecificGenericFiles.length === 0,
    foreignSiteFiles,
    customerSpecificGenericFiles,
    fixtureFileCount: fixtureFiles.length,
  };
}
