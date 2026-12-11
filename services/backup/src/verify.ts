// The restore check served at /verify. The Owner picks the private key, one backup file (downloaded from the R2
// dashboard) and its manifest; the page decrypts every chunk in the browser and compares sizes and SHA-256 sums with
// the manifest. Nothing is uploaded. This proves the key pair and the file without any computer set-up.
// VERIFY_JS is plain browser JavaScript, kept free of backslashes so it survives the template string; the unit test
// runs the same source in Node against a file made by the container's encryptFile.
export const VERIFY_JS = `
async function verifyBackup(privatePem, file, manifest, onProgress) {
  const subtle = crypto.subtle;
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const hex = (buf) => Array.from(new Uint8Array(buf), (x) => x.toString(16).padStart(2, '0')).join('');
  const b64bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const bytes = async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer());
  const u32 = (b) => b[0] * 16777216 + b[1] * 65536 + b[2] * 256 + b[3];
  const LIMIT = 512 * 1024 * 1024;
  const checks = [];
  const check = (ok, text) => { checks.push({ ok, text }); return ok; };

  if (dec.decode(await bytes(0, 6)) !== 'QMBK1' + String.fromCharCode(10)) throw new Error('這不是 QuizMan 備份檔（開頭不是 QMBK1）');
  let pos = 6;
  const hlen = u32(await bytes(pos, pos + 4));
  const header = JSON.parse(dec.decode(await bytes(pos + 4, pos + 4 + hlen)));
  pos += 4 + hlen;

  const body = privatePem.replace(/-----[^-]+-----/g, '').split('').filter((c) => /[A-Za-z0-9+/=]/.test(c)).join('');
  let priv;
  try {
    priv = await subtle.importKey('pkcs8', b64bytes(body), { name: 'RSA-OAEP', hash: 'SHA-256' }, true, ['decrypt']);
  } catch (e) {
    throw new Error('讀不懂私密金鑰檔，請選 quizman-backup-private-key.pem');
  }
  const jwk = await subtle.exportKey('jwk', priv);
  const pub = await subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RSA-OAEP-256', ext: true },
    { name: 'RSA-OAEP', hash: 'SHA-256' }, true, ['encrypt']);
  const spki = btoa(String.fromCharCode(...new Uint8Array(await subtle.exportKey('spki', pub))));
  const myKeyId = hex(await subtle.digest('SHA-256', enc.encode('-----BEGINPUBLICKEY-----' + spki + '-----ENDPUBLICKEY-----'))).slice(0, 16);
  if (!check(myKeyId === header.keyId, '金鑰識別碼：備份 ' + header.keyId + '，你的私密金鑰 ' + myKeyId))
    return { ok: false, checks, header, myKeyId };

  let raw;
  try {
    raw = await subtle.decrypt({ name: 'RSA-OAEP' }, priv, b64bytes(header.wrappedKey));
  } catch (e) {
    check(false, '私密金鑰解不開這個檔案的資料金鑰');
    return { ok: false, checks, header, myKeyId };
  }
  const aes = await subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  const keep = file.size <= LIMIT;
  const parts = [];
  let total = 0;
  let chunks = 0;
  for (let i = 0; ; i += 1) {
    if (pos + 32 > file.size) throw new Error('備份檔不完整（被截斷）');
    const len = u32(await bytes(pos, pos + 4));
    if (pos + 32 + len > file.size) throw new Error('備份檔不完整（被截斷）');
    const iv = await bytes(pos + 4, pos + 16);
    const sealed = await bytes(pos + 16, pos + 32 + len);
    pos += 32 + len;
    const last = pos >= file.size;
    let plain;
    try {
      plain = await subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('QMBK1|' + i + '|' + (last ? 1 : 0)) }, aes, sealed);
    } catch (e) {
      throw new Error('第 ' + (i + 1) + ' 段驗證失敗：檔案被改過、順序錯亂或被截斷');
    }
    total += plain.byteLength;
    chunks += 1;
    if (keep) parts.push(plain);
    if (onProgress) onProgress(pos, file.size);
    if (last) break;
  }
  check(true, '全部 ' + chunks + ' 段都解密並通過驗證');
  const result = { ok: true, checks, header, myKeyId, chunks, bytes: total };
  if (manifest) {
    check(manifest.encrypted && manifest.encrypted.keyId === header.keyId, '說明檔的金鑰識別碼與檔案相符');
    check(manifest.encrypted && manifest.encrypted.bytes === file.size, '加密檔大小與說明檔相符（' + file.size + ' bytes）');
    check(manifest.dump && manifest.dump.bytes === total, '解密後大小與說明檔相符（' + total + ' bytes）');
    if (keep) {
      result.encryptedSha256 = hex(await subtle.digest('SHA-256', await file.arrayBuffer()));
      result.dumpSha256 = hex(await subtle.digest('SHA-256', await new Blob(parts).arrayBuffer()));
      check(manifest.encrypted.sha256 === result.encryptedSha256, '加密檔 SHA-256 與說明檔相符');
      check(manifest.dump.sha256 === result.dumpSha256, '解密後 SHA-256 與說明檔相符');
    } else {
      check(true, '檔案超過 512 MB，瀏覽器只比對大小；完整比對用 tools/backup/restore.mjs');
    }
    if (manifest.restoreTest) check(manifest.restoreTest.ok === true, '備份當天的還原測試：' + (manifest.restoreTest.ok ? '通過' : '失敗'));
  }
  result.ok = checks.every((c) => c.ok);
  return result;
}
`;

export const VERIFY_HTML = `<!doctype html>
<html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>QuizMan 備份檢查</title>
<style>body{font:16px/1.6 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem}
label{display:block;margin:.75rem 0}button{font-size:1rem;padding:.5rem 1rem}
.ok{color:#14632b}.bad{color:#a11}li{margin:.25rem 0}</style>
<h1>QuizMan 備份檢查</h1>
<p>選私密金鑰、一個備份檔（<code>.qmbk</code>）和它的說明檔（<code>.manifest.json</code>）。檔案只在你的瀏覽器裡解密，不會上傳到任何地方。</p>
<label>私密金鑰 <input type="file" id="key" accept=".pem"></label>
<label>備份檔 <input type="file" id="file" accept=".qmbk"></label>
<label>說明檔（建議） <input type="file" id="man" accept=".json"></label>
<button id="go">開始檢查</button>
<p id="prog"></p>
<ul id="out"></ul>
<script>${VERIFY_JS}
document.getElementById('go').onclick = async () => {
  const out = document.getElementById('out');
  const prog = document.getElementById('prog');
  out.textContent = '';
  const line = (ok, text) => { const li = document.createElement('li'); li.className = ok ? 'ok' : 'bad'; li.textContent = (ok ? '✓ ' : '✗ ') + text; out.appendChild(li); };
  try {
    const key = document.getElementById('key').files[0];
    const file = document.getElementById('file').files[0];
    const man = document.getElementById('man').files[0];
    if (!key || !file) throw new Error('請先選私密金鑰和備份檔');
    const manifest = man ? JSON.parse(await man.text()) : null;
    const r = await verifyBackup(await key.text(), file, manifest, (a, b) => { prog.textContent = Math.floor((a / b) * 100) + '%'; });
    r.checks.forEach((c) => line(c.ok, c.text));
    line(r.ok, r.ok ? '這份備份可以用你的私密金鑰還原' : '這份備份沒有通過檢查');
  } catch (e) {
    line(false, e.message);
  }
};
</script>
</html>`;
