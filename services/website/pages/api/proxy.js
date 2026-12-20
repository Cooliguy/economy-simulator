import axios from 'axios';
import getConfig from 'next/config';
import { getBaseUrl } from '../../lib/request';

/**
 * The proxy forwards requests (with cookies and the server-side authorization header) to the backend, so it must
 * only ever talk to the backend's own origins. Origins are compared exactly (scheme + host + port). The old check
 * only compared the registrable domain, which allowed e.g. http://localhost:6379 (Redis) or any other port/service
 * on the same host - a server-side request forgery hole.
 *
 * Allowed origins: the origin of baseUrl, plus the origins produced by apiFormat (where "{0}" in the host may be
 * any single DNS label, e.g. https://{0}.roblox.com{1} allows https://catalog.roblox.com).
 */
const UrlUtilities = (() => {
  const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const getAllowedOrigins = () => {
    const config = getConfig();
    const backend = (config && config.publicRuntimeConfig && config.publicRuntimeConfig.backend) || {};
    const exact = [new URL(getBaseUrl()).origin.toLowerCase()];
    const patterns = [];
    if (typeof backend.apiFormat === 'string') {
      const originTemplate = backend.apiFormat.match(/^https?:\/\/[^/]+/i);
      if (originTemplate) {
        const template = originTemplate[0].replace('{1}', '').toLowerCase();
        if (template.includes('{0}')) {
          const regex = '^' + escapeRegex(template).replace(escapeRegex('{0}'), '[a-z0-9-]+') + '$';
          patterns.push(new RegExp(regex));
        } else {
          exact.push(new URL(template).origin.toLowerCase());
        }
      }
    }
    return { exact, patterns };
  };

  return {
    isSafe: (rawUrl) => {
      if (typeof rawUrl !== 'string' || rawUrl.length === 0) return false;
      let parsed;
      try {
        parsed = new URL(rawUrl);
      } catch (e) {
        return false;
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
      if (parsed.username || parsed.password) return false;
      const origin = parsed.origin.toLowerCase();
      const { exact, patterns } = getAllowedOrigins();
      return exact.includes(origin) || patterns.some((r) => r.test(origin));
    },
  }
})();

const actualHandler = async (req, res) => {
  const fullUrl = req.query.url;
  // Right now we just validate the URL. 
  // A safer approach might be to just send the parts of the URL (query params, path, api site) to this handler, then construct the correct URL here.
  const isUrlSafe = UrlUtilities.isSafe(fullUrl);// typeof fullUrl === 'string' && fullUrl.toLowerCase().startsWith(getBaseUrl())

  if (getConfig().publicRuntimeConfig.backend.proxyEnabled !== true || !isUrlSafe) {
    return res.status(500).json({
      success: false,
    });
  }
  try {
    let requestHeaders = {
      cookie: req.headers['cookie'] || '',
      'x-csrf-token': req.headers['x-csrf-token'] || '',
      'user-agent': req.headers['user-agent'],
    }
    const authHeaderValue = getConfig().serverRuntimeConfig.backend.authorization;
    if (typeof authHeaderValue === 'string')
      requestHeaders[getConfig().serverRuntimeConfig.backend.authorizationHeader || 'authorization'] = authHeaderValue;

    // TODO: whitelisted headers might be safer...
    for (const key in req.headers) {
      if (key === 'host' || key === 'connection' || key === 'accept-encoding' || key === 'host') {
        continue;
      }
      requestHeaders[key] = req.headers[key];
    }
    const result = await axios.request({
      method: req.method,
      url: fullUrl,
      data: req.body,
      maxRedirects: 0,
      headers: requestHeaders,
      validateStatus: () => true,
    });
    for (const item of Object.getOwnPropertyNames(result.headers)) {
      let value = result.headers[item];
      if (item === 'set-cookie') {
        // TODO: "localhost" needs to be configurable
        if (typeof value === 'string') {
          value = value.replace(/roblox\.com/g, 'localhost');
        } else {
          value.forEach((v, i, arr) => {
            arr[i] = v.replace(/roblox\.com/g, 'localhost');
          });
        }
      }
      res.setHeader(item, value);
    }
    res.status(result.status);
    res.send(result.data);
    res.end();
  } catch (e) {
    console.error(e);
    res.status(500).json({
      success: false
    })
    res.end();
  }
}

export default function handler(req, res) {
  return new Promise((resolve, reject) => {
    let chunks = []
    req.on('data', function (chunk) {
      chunks.push(chunk);
    })
    req.on('end', function () {
      req.body = Buffer.concat(chunks);
      actualHandler(req, res).then(() => resolve()).catch(e => reject(e));
    })
  })

}

export const config = {
  api: {
    bodyParser: false,
  },
}

export {
  UrlUtilities,
}