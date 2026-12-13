import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { download } from './bootstrap-jaitts.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','bin','jaitts');
await mkdir(path.join(root,'sources'),{recursive:true});await mkdir(path.join(root,'wheels'),{recursive:true});
const sources=[
  ['encodec-0.1.1.tar.gz','https://files.pythonhosted.org/packages/62/59/e47bbd0542d0e6f4ce9983d5eb458a01d4b42c81e5c410cb9e159b1061ae/encodec-0.1.1.tar.gz','36dde98ccfe6c51a15576476cadfcb3b35a63507b8b8555abd69889a6fba6772'],
];
// The remaining reviewed URLs are taken from the version-specific official
// PyPI metadata, but the archive SHA-256 must match our reviewed allowlist.
const pending=[
  ['antlr4-python3-runtime','4.9.3','f224469b4168294902bb1efa80a8bf7855f24c99aef99cbefc1bcd3cce77881b'],
  ['transformers-stream-generator','0.0.5','271deace0abf9c0f83b36db472c8ba61fdc7b04d1bf89d845644acac2795ed57']
];
for(const[name,version,sha]of pending){
  const metadata=path.join(root,'sources',`${name}-${version}.json`);
  await download(`https://pypi.org/pypi/${name}/${version}/json`,metadata);
  const {readFile}=await import('node:fs/promises');const data=JSON.parse(await readFile(metadata,'utf8'));
  const asset=data.urls.find(a=>a.packagetype==='sdist'&&a.digests.sha256===sha);
  if(!asset||new URL(asset.url).hostname!=='files.pythonhosted.org')throw new Error('Unreviewed source asset');
  sources.push([asset.filename,asset.url,sha]);
}
for(const[file,url,sha]of sources)await download(url,path.join(root,'sources',file),sha);
