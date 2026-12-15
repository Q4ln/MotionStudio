import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const host = process.env.MS_PORTAL_SSH;
if (!host || !/^\w[\w.-]*@[\w.-]+$/.test(host)) throw Error('Set MS_PORTAL_SSH to user@host');
const flags = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=12'];
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const id =
  'release-' +
  new Date().toISOString().replace(/\D/g, '').slice(0, 14) +
  '-' +
  randomBytes(4).toString('hex');
const zip = id + '.tar.gz';
const ssh = (cmd) => execFileSync('ssh', [...flags, host, cmd], { stdio: 'inherit' });
try {
  execFileSync('tar', ['-czf', zip, '-C', 'dist', '.']);
  const sum = sha(readFileSync(zip));
  const home = sha(readFileSync('dist/index.html'));
  execFileSync('scp', [...flags, zip, host + ':' + zip], { stdio: 'inherit' });
  // The uploaded archive is unpacked as the SSH user. Only publish the checked directory.
  ssh(`set -eu
    test "$(sha256sum ${zip} | cut -d' ' -f1)" = "${sum}"
    mkdir ${id}
    tar -xzf ${zip} -C ${id}
    rm -- ${zip}
    test -f ${id}/index.html && test -s ${id}/manual.pdf
    if find ${id} ! -type f ! -type d | grep -q .; then exit 1; fi
    root=/srv/motionstudio/www
    test -L "$root/current"
    old=$(readlink "$root/current")
    sudo -n mv -T ${id} "$root/${id}"
    cd "$root"
    sudo -n chown -R root:root ${id}
    sudo -n chmod -R u=rwX,go=rX ${id}
    switch_release(){
      sudo -n ln -s "$1" next-${id}
      sudo -n mv -Tf next-${id} current
    }
    switch_release ${id}
    if [ "$(curl -fsS --max-time 12 --resolve ms.hotuns.me:443:127.0.0.1 https://ms.hotuns.me/ | sha256sum | cut -d' ' -f1)" != "${home}" ]; then
      switch_release "$old"
      echo 'Origin hash mismatch, previous site restored' >&2
      exit 1
    fi
    printf 'Active: %s, previous: %s\\n' ${id} "$old"`);
} finally {
  rmSync(zip, { force: true });
}
