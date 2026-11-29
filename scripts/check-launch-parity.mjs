import { readFileSync } from 'node:fs';

function readInstant(platform, path, pattern, parse) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const value = source.match(pattern)?.[1];
  if (!value) throw new Error(`Could not find the ${platform} launch instant in ${path}`);

  const milliseconds = parse(value);
  if (!Number.isSafeInteger(milliseconds)) throw new Error(`Invalid ${platform} launch instant: ${value}`);
  return new Date(milliseconds).toISOString();
}

const web = readInstant(
  'web', 'apps/web/src/features/launch/LaunchGate.tsx',
  /\bconst launchDateTime = '([^']+)'/, Date.parse,
);
const android = readInstant(
  'Android', 'apps/android/app/src/main/java/com/cookist/app/MainActivity.kt',
  /\bval LaunchAtMillis = Instant\.parse\("([^"]+)"\)/, Date.parse,
);
const ios = readInstant(
  'iOS', 'apps/ios/Cookist/CookistApp.swift',
  /\blet launchDate = Date\(timeIntervalSince1970: ([\d_]+)\)/,
  (value) => Number(value.replaceAll('_', '')) * 1000,
);

if (android !== web || ios !== web) {
  throw new Error(`Launch instants differ: web=${web}, Android=${android}, iOS=${ios}`);
}

console.log(`Web, Android, and iOS launch at ${web}`);
