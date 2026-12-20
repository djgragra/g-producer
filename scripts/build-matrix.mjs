// Which systems the "Build installers" workflow builds for. A trial run (no release version) builds only the Windows
// installer: macOS minutes cost ten times a Linux minute and a trial is looked at on Windows. A release builds all four.
// Prints `matrix=<json>` for $GITHUB_OUTPUT. Usage: RELEASE=true|false node scripts/build-matrix.mjs

const ALL = [
  { os: 'ubuntu-latest', id: 'linux-x64', exe: 'g-producer', ext: 'tar.gz', target: '--linux AppImage --x64', unpacked: 'release/linux-unpacked/g-producer', installer: 'G-Producer-*.AppImage' },
  { os: 'macos-latest', id: 'macos-arm64', exe: 'g-producer', ext: 'tar.gz', target: '--mac dmg --arm64', unpacked: 'release/mac-arm64/G-Producer.app/Contents/MacOS/G-Producer', installer: 'G-Producer-*-arm64.dmg' },
  { os: 'macos-15-intel', id: 'macos-x64', exe: 'g-producer', ext: 'tar.gz', target: '--mac dmg --x64', unpacked: 'release/mac/G-Producer.app/Contents/MacOS/G-Producer', installer: 'G-Producer-*-x64.dmg' },
  { os: 'windows-latest', id: 'win-x64', exe: 'g-producer.exe', ext: 'zip', target: '--win nsis --x64', unpacked: 'release/win-unpacked/G-Producer.exe', installer: 'G-Producer-Setup-*.exe' },
];

export function matrixFor(release) {
  return { include: release ? ALL : ALL.filter((entry) => entry.id === 'win-x64') };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('build-matrix.mjs')) {
  console.log(`matrix=${JSON.stringify(matrixFor(process.env.RELEASE === 'true'))}`);
}
