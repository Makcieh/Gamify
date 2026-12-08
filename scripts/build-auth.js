import { copyFile, mkdir } from "node:fs/promises";

const directory = new URL("../public/vendor/", import.meta.url);
const bundle = new URL(import.meta.resolve("@supabase/supabase-js/dist/umd/supabase.js"));
const license = new URL("LICENSE", import.meta.resolve("@supabase/supabase-js/package.json"));

await mkdir(directory, { recursive: true });
await Promise.all([
  copyFile(bundle, new URL("supabase.js", directory)),
  copyFile(license, new URL("supabase-LICENSE.txt", directory)),
]);
