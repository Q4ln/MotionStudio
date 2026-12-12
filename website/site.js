const buttons = document.querySelectorAll('[data-angle]');
buttons.forEach(button => button.addEventListener('click', () => {
  const angle = Number(button.dataset.angle);
  buttons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  document.querySelector('#heading').style.transform = `rotate(${angle}deg)`;
  document.querySelector('#angle').replaceChildren(document.createTextNode(String(Math.abs(angle))), Object.assign(document.createElement('span'), {textContent:'°'}));
  const radians = angle * Math.PI / 180;
  document.querySelector('#turn-arc').setAttribute('d', `M200 35 A165 165 0 0 ${angle > 0 ? 1 : 0} ${200 + 165 * Math.sin(radians)} ${200 - 165 * Math.cos(radians)}`);
}));

// The updater publishes this manifest only after the mirrored release has been verified.
const releases = new URL('https://objectstorageapi.bja.sealos.run/xxnaqnbp-motionstudio/releases/');
fetch(new URL('latest.json', releases), {signal:AbortSignal.timeout(6000)})
  .then(response => {if(!response.ok) throw new Error('Release unavailable'); return response.json();})
  .then(release => {
    if(typeof release.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(release.version)) return;
    const version = release.version;
    const url = new URL(`v${version}/MotionStudio-${version}-x64-setup.exe`, releases);
    if(release.platforms?.['windows-x86_64-nsis']?.url !== url.href) return;
    const zip = new URL(`v${version}/MotionStudio-${version}-windows-x64.zip`, releases);
    const portable = release.platforms?.['windows-x86_64-portable']?.url === zip.href;
    const installer = document.querySelector('[data-installer]');
    if (installer) { installer.href = url.href; installer.hidden = !portable; }
    for (const link of document.querySelectorAll('[data-download], #download-link')) {
      link.href = portable ? zip.href : url.href;
      link.textContent = portable ? '下载 Windows 便携版' : '下载 Windows 安装包';
    }
    const releaseNotes = document.querySelector('#release-notes');
    if (releaseNotes) releaseNotes.href = `https://github.com/hotuns/MotionStudio/releases/tag/v${version}`;
    document.querySelector('#release-info').textContent = `v${version} · Windows x64 · ${portable ? "便携版 ZIP" : "安装版"} · Sealos 下载`;
  }).catch(() => {});
