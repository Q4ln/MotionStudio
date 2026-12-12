import { createHash, createPublicKey, verify } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const repository = 'hotuns/MotionStudio';
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function pluginPackages(root){
  const registry=JSON.parse(readFileSync(join(root,'src/plugins.json'),'utf8'));
  return Object.entries(registry).map(([id,{version,api,minHost,maxHost,notes}])=>{
    if(!/^[a-z][a-z0-9-]{0,39}$/.test(id)||!/^\d+\.\d+\.\d+$/.test(version))throw Error('Invalid plugin registration');
    return {id,version,api,minHost,maxHost,notes,file:'MotionStudio-'+id+'-'+version+'.msplugin'};
  });
}

function checkPlugin({manifest,code},plugin){
  const data=JSON.parse(manifest);
  if(data.format!=='msplugin-v1'||['id','version','api','minHost','maxHost','notes'].some(key=>data[key]!==plugin[key])
    ||typeof code!=='string'||!code.length||data.sha256!==sha256(code)||data.size!==Buffer.byteLength(code)
    ||Buffer.byteLength(manifest)>16384||Buffer.byteLength(JSON.stringify({manifest,code}))>11*1024*1024){
    throw Error('Invalid or stale plugin: '+plugin.id);
  }
}

export function readPluginBuild(root,plugin){
  const payload=JSON.parse(readFileSync(join(root,'target/ms-plugins',plugin.id+'.msplugin'),'utf8'));
  checkPlugin(payload,plugin);
  return payload;
}

export function readReleaseConfig(root) {
  const read = path => readFileSync(join(root, path), 'utf8');
  const { version } = JSON.parse(read('package.json'));
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('Release versions must be stable SemVer (X.Y.Z)');
  }
  const tauri = JSON.parse(read('src-tauri/tauri.conf.json'));
  const npmLock = JSON.parse(read('package-lock.json'));
  if (tauri.version !== version || npmLock.version !== version || npmLock.packages[''].version !== version) {
    throw new Error('Tauri, npm package, and npm lockfile versions must agree');
  }
  const cargoPackages = read('Cargo.lock').split(/^\[\[package\]\]/m);
  for (const path of ['src-tauri', 'crates/engine', 'crates/host']) {
    const manifest = read(path + '/Cargo.toml');
    const name = manifest.match(/^name = "([^"]+)"/m)?.[1];
    const locked = cargoPackages.find(block => block.match(/^name = "([^"]+)"/m)?.[1] === name);
    if (manifest.match(/^version = "([^"]+)"/m)?.[1] !== version
      || locked?.match(/^version = "([^"]+)"/m)?.[1] !== version) {
      throw new Error('Version mismatch: ' + path + '/Cargo.toml or Cargo.lock');
    }
  }
  const tag = 'v' + version;
  const setup = 'MotionStudio-' + version + '-x64-setup.exe';
  const portable = 'MotionStudio-' + version + '-windows-x64.zip';
  const plugins = pluginPackages(root);
  const notesPath = join(root, 'docs/releases', tag + '.md');
  const notes = existsSync(notesPath) ? readFileSync(notesPath, 'utf8').replace(/\r\n/g, '\n').trim() : '';
  return {
    root, version, tag, setup, portable, plugins, notes, publicKey: tauri.plugins.updater.pubkey,
    directory: join(root, 'artifacts', 'release-' + tag),
    sourceFile: join(root, 'artifacts', 'release-' + tag + '.source.json'),
    names: [portable, portable + '.sig', setup, setup + '.sig', ...plugins.flatMap(({file})=>[file,file+'.sig']), 'latest.json', 'SHA256SUMS.txt'],
    download: name => 'https://github.com/' + repository + '/releases/download/' + tag + '/' + name,
  };
}

export function verifyInstaller(bytes, signature, config) {
  const signed = Buffer.from(signature, 'base64').toString('utf8').split(/\r?\n/);
  const key = Buffer.from(config.publicKey, 'base64').toString('utf8').split(/\r?\n/);
  const publicPacket = Buffer.from(key[1] ?? '', 'base64');
  const packet = Buffer.from(signed[1] ?? '', 'base64');
  const commentSignature = Buffer.from(signed[3] ?? '', 'base64');
  if (publicPacket.length !== 42 || !['Ed', 'ED'].includes(publicPacket.subarray(0, 2).toString('ascii'))
    || packet.length !== 74 || packet.subarray(0, 2).toString('ascii') !== 'ED'
    || commentSignature.length !== 64 || !signed[2]?.startsWith('trusted comment: ')) {
    throw new Error('Invalid or unsupported update signature');
  }
  const comment = signed[2].slice('trusted comment: '.length);
  const versions = comment.split('\t').filter(field => field.startsWith('version:'));
  if (!publicPacket.subarray(2, 10).equals(packet.subarray(2, 10))
    || versions.length !== 1 || versions[0] !== 'version:' + config.version) {
    throw new Error('Wrong signing key or signed version');
  }
  // Same Minisign ED / BLAKE2b-512 / Ed25519 checks as the updater, without
  // compiling or running the desktop application to verify a release.
  const publicKey = createPublicKey({
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), publicPacket.subarray(10)]),
    format: 'der', type: 'spki',
  });
  const fileSignature = packet.subarray(10);
  if (!verify(null, createHash('blake2b512').update(bytes).digest(), publicKey, fileSignature)
    || !verify(null, Buffer.concat([fileSignature, Buffer.from(comment)]), publicKey, commentSignature)) {
    throw new Error('Installer or signed version failed signature verification');
  }
}

export function readReleaseAssets(config) {
  const names = readdirSync(config.directory);
  if (names.length !== config.names.length || names.some(name => !config.names.includes(name))) {
    throw new Error('Expected exactly the signed portable, installer, plugin and update files');
  }
  const files = new Map(config.names.map(name => {
    const bytes = readFileSync(join(config.directory, name));
    if (!bytes.length) throw new Error('Empty release asset: ' + name);
    return [name, { bytes, digest: sha256(bytes) }];
  }));
  const manifest = JSON.parse(files.get('latest.json').bytes.toString('utf8'));
  if (manifest.version !== config.version || manifest.notes !== config.notes
    || !Number.isFinite(Date.parse(manifest.pub_date)) || Object.keys(manifest.platforms ?? {}).length !== 2) {
    throw new Error('Updater manifest differs from the release');
  }
  if(!Array.isArray(manifest.plugins)||manifest.plugins.length!==config.plugins.length)throw Error('Plugin catalog differs from release');
  const packages = [config.portable, config.setup, ...config.plugins.map(p=>p.file)];
  for(const name of packages){
    const signature=files.get(name+'.sig').bytes.toString('utf8').trim();
    const plugin=config.plugins.find(p=>p.file===name);
    if(plugin){
      const bytes=files.get(name).bytes;
      verifyInstaller(bytes,signature,{...config,version:plugin.version});
      const payload=JSON.parse(bytes);
      checkPlugin(payload,plugin);
      const descriptor=manifest.plugins.find(d=>d.manifest===payload.manifest&&d.signature===payload.signature);
      if(!descriptor)throw Error('Plugin descriptor differs from release');
      verifyInstaller(Buffer.from(descriptor.manifest),descriptor.signature,{...config,version:plugin.version});
      continue;
    }else{
      const platform=manifest.platforms['windows-x86_64-'+(name===config.setup?'nsis':'portable')];
      if(platform?.url!==config.download(name)||platform.signature!==signature) throw Error('Updater manifest differs from the release');
    }
    verifyInstaller(files.get(name).bytes,signature,config);
  }
  if(files.get('SHA256SUMS.txt').bytes.toString('utf8').trim()!==packages.map(name=>files.get(name).digest+'  '+name).join('\n')){
    throw Error('Package checksum mismatch');
  }
  if (files.get(config.setup).bytes.subarray(0, 2).toString() !== 'MZ') throw new Error('Installer is not a PE executable');
  if (files.get(config.portable).bytes.subarray(0, 2).toString() !== 'PK') throw new Error('Invalid portable ZIP');
  return files;
}

export function verifyBuildSource(config, files, commit) {
  const source = JSON.parse(readFileSync(config.sourceFile, 'utf8'));
  if (source.commit !== commit || source.version !== config.version
    || files.size !== Object.keys(source.sha256 ?? {}).length
    || [...files].some(([name, file]) => source.sha256[name] !== file.digest)) {
    throw new Error('Release artifacts do not belong to this commit; rebuild from their original clean source');
  }
}
