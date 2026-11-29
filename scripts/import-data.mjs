// One-off: copy boxes, events and timetable imports from a folder of exported JSON files into Supabase.
// Usage: node scripts/import-data.mjs <export-dir> <supabase-url> <service-role-key> <user-id>
// The export folder holds items/, events/ and imports/ (one <id>.json per document).
import fs from "node:fs";
import path from "node:path";

const [dir, url, key, userId] = process.argv.slice(2);
if (!dir || !url || !key || !userId) { console.error("Usage: node scripts/import-data.mjs <export-dir> <supabase-url> <service-role-key> <user-id>"); process.exit(1); }

for (const table of ["items", "events", "imports"]) {
  const folder = path.join(dir, table);
  if (!fs.existsSync(folder)) { console.log(`${table}: no folder, skipped`); continue; }
  const rows = fs.readdirSync(folder).filter((f) => f.endsWith(".json")).map((f) => ({ id: f.slice(0, -5), user_id: userId, data: JSON.parse(fs.readFileSync(path.join(folder, f), "utf8")) }));
  for (let i = 0; i < rows.length; i += 50) {
    const res = await fetch(`${url}/rest/v1/${table}?on_conflict=id`, {
      method: "POST",
      headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(rows.slice(i, i + 50)),
    });
    if (!res.ok) { console.error(`${table}: failed (${res.status}) ${await res.text()}`); process.exit(1); }
  }
  console.log(`${table}: ${rows.length} copied`);
}
