import { expect } from "chai";

// jest.mock is hoisted above imports, so the shared mutable config object is created inside the factory.
jest.mock('next/config', () => {
  const backend = {
    baseUrl: 'https://www.roblox.com',
    apiFormat: 'https://{0}.roblox.com{1}',
  };
  global.mockBackend = backend;
  return () => ({
    publicRuntimeConfig: { backend },
    serverRuntimeConfig: { backend: {} },
  });
});
const mockBackend = () => global.mockBackend;

import { UrlUtilities } from "../pages/api/proxy";

describe('UrlUtilities.IsSafe()', () => {
  afterEach(() => {
    mockBackend().baseUrl = 'https://www.roblox.com';
    mockBackend().apiFormat = 'https://{0}.roblox.com{1}';
  });

  it('must return that a valid URL is safe', () => {
    const result = UrlUtilities.isSafe('https://www.roblox.com/test/goodUrl');
    expect(result).eq(true);
  });
  it('must return that a valid uppercase URL is safe', () => {
    const result = UrlUtilities.isSafe(('https://www.roblox.com/test/goodUrl').toUpperCase());
    expect(result).eq(true);
  });
  it('must return that a valid URL on different api subdomain is safe', () => {
    const result = UrlUtilities.isSafe('https://api.roblox.com/test/goodUrl');
    expect(result).eq(true);
  });
  it('must return that a similar but invalid url is NOT safe', () => {
    for (const item of ['https://www.robloxlabs.com/test/badUrl', 'https://www.roblox.co/test/badUrl', 'https://www.roblox-com.com/test/badUrl']) {
      const result = UrlUtilities.isSafe(item);
      expect(result).eq(false);
    }
  });
  it('must reject other ports, schemes, nested subdomains and credentials (SSRF)', () => {
    for (const item of [
      'https://www.roblox.com:6379/',
      'http://www.roblox.com/test', // scheme differs from the configured origin
      'https://a.b.roblox.com/test',
      'https://user:pass@www.roblox.com/test',
      'file:///etc/passwd',
      'not a url',
      '',
    ]) {
      expect(UrlUtilities.isSafe(item), item).eq(false);
    }
  });
  it('only allows the exact local origin when running on localhost', () => {
    mockBackend().baseUrl = 'http://localhost:5000';
    mockBackend().apiFormat = 'http://localhost:5000/apisite/{0}{1}';
    expect(UrlUtilities.isSafe('http://localhost:5000/apisite/catalog/v1/x')).eq(true);
    for (const item of ['http://localhost:6379/', 'http://localhost:5432/', 'http://localhost/', 'http://127.0.0.1:5000/']) {
      expect(UrlUtilities.isSafe(item), item).eq(false);
    }
  });
});
