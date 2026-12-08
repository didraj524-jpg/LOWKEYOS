import http from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { URL } from 'node:url';

let clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
let clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
const clientJsonPath = process.argv[2];
if (clientJsonPath) {
  const config = JSON.parse(await readFile(clientJsonPath, 'utf8'));
  const client = config.installed ?? config.web;
  clientId ??= client?.client_id;
  clientSecret ??= client?.client_secret;
}
if (!clientId || !clientSecret) {
  throw new Error('Pass a downloaded OAuth client JSON path or set GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET in server/.backup-oauth.env.');
}

const redirectUri = 'http://localhost:53682/oauth2callback';
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, redirectUri);
  if (url.pathname !== '/oauth2callback') {
    res.writeHead(404).end();
    return;
  }
  const code = url.searchParams.get('code');
  if (!code) {
    res.writeHead(400, { 'Content-Type': 'text/plain' }).end('Google authorization was not completed. You can close this tab.');
    server.close();
    return;
  }
  try {
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    const tokens = await tokenResponse.json();
    if (!tokenResponse.ok || !tokens.refresh_token) throw new Error('Google did not issue a refresh token.');
    await writeFile(new URL('../.backup-refresh-token', import.meta.url), `${tokens.refresh_token}\n`, { mode: 0o600 });
    res.writeHead(200, { 'Content-Type': 'text/plain' }).end('Google Drive authorization saved. You can close this tab.');
    console.log('Authorization complete. The refresh token was saved to the ignored file server/.backup-refresh-token. Do not commit or share it.');
  } catch (error) {
    res.writeHead(500, { 'Content-Type': 'text/plain' }).end('Authorization could not be saved. You can close this tab.');
    console.error(`Google authorization failed: ${error.message}`);
  } finally {
    server.close();
  }
});

server.listen(53682, 'localhost', () => {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/drive.file',
    access_type: 'offline',
    prompt: 'consent',
  });
  console.log(`Open this URL to authorize your dedicated Google account:\nhttps://accounts.google.com/o/oauth2/v2/auth?${params}`);
});
