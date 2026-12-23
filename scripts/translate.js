// Translation workflow for actors, scenes and effects of the premium modules.
//
//   Bun run translate:extract <Foundry Data/modules folder> [module id...]
//     Reads the installed modules and writes the English text next to the existing
//     Translation into translate/. That folder is not tracked by git.
//
//   Bun run translate:apply
//     Copies the filled "ru" values into public/compendium. English text never gets there.
import { cp, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ClassicLevel } from "classic-level";

const workdir = "translate";
const outdir = "public/compendium";

const readJson = (file) => (existsSync(file) ? Bun.file(file).json() : undefined);
const writeJson = (file, data) => Bun.write(file, `${JSON.stringify(data, null, 2)}\n`);

const isLeaf = (value) => typeof value?.en === "string" && typeof value.ru === "string";
const hasText = (html) => (html ?? "").replaceAll(/<[^>]*>|&nbsp;|\s/g, "") !== "";
const hasCyrillic = (text) => /[а-яё]/i.test(text);
const byName = (a, b) => a.name.localeCompare(b.name, "en");

// Scene labels are translated by their text, plain numbers do not need it.
const labels = (documents = []) => {
  const texts = documents.map(({ text }) => text).filter((text) => /\p{L}/u.test(text ?? ""));
  return Object.fromEntries([...new Set(texts)].toSorted().map((text) => [text, text]));
};

// English fields by document type. The names match public/compendium/mapping.json.
const fields = {
  Actor: ({ name, prototypeToken, system: { details = {} } }) => ({
    name,
    description: details.biography?.value,
    gmnotes: details.gmnotes?.value,
    vehicleDescription: details.description?.value,
    tokenName: prototypeToken?.name === name ? undefined : prototypeToken?.name,
  }),
  Scene: ({ name, navName, notes, drawings }) => ({
    name,
    navName,
    notes: labels(notes),
    drawings: labels(drawings),
  }),
  ActiveEffect: ({ name, description }) => ({ name, description }),
};

const collections = { Actor: "actors", Scene: "scenes", ActiveEffect: "effects" };

// Reads a copy, so the pack of an installed module is never opened for writing.
async function readPack(directory, collection) {
  const copy = await mkdtemp(path.join(os.tmpdir(), "wfrp4e-pack-"));
  const documents = new Map();
  const folders = new Map();
  const embedded = [];

  try {
    await cp(directory, copy, {
      recursive: true,
      filter: (source) => path.basename(source) !== "LOCK",
    });
    const db = new ClassicLevel(copy, { createIfMissing: false, valueEncoding: "json" });

    try {
      for await (const [key, value] of db.iterator()) {
        const [, type, id] = key.split("!");
        if (type === collection) {
          documents.set(id, value);
        } else if (type === "folders") {
          folders.set(id, value.name);
        } else if (type === "scenes.notes" || type === "scenes.drawings") {
          embedded.push({ parent: id.split(".")[0], field: type.split(".")[1], value });
        }
      }
    } finally {
      await db.close();
    }
  } finally {
    await rm(copy, { recursive: true, force: true });
  }

  // Documents only hold the ids of embedded ones, those are stored separately.
  for (const document of documents.values()) {
    if (collection === "scenes") {
      document.notes = [];
      document.drawings = [];
    }
  }
  for (const { parent, field, value } of embedded) {
    documents.get(parent)?.[field].push(value);
  }

  return { documents: [...documents.values()].toSorted(byName), folders };
}

// Pairs the English text with the translation from the work file or the published one.
function pair(english, work, published) {
  if (typeof english === "string") {
    const ru = work?.ru || (typeof published === "string" ? published.trim() && published : "");
    return hasText(english) ? { en: english, ru: ru || "" } : undefined;
  }

  const result = Object.entries(english ?? {})
    .map(([key, value]) => [key, pair(value, work?.[key], published?.[key])])
    .filter(([, value]) => value);
  return result.length > 0 ? Object.fromEntries(result) : undefined;
}

function* leaves(node, trail = []) {
  if (isLeaf(node)) {
    yield { ...node, trail };
  } else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      yield* leaves(value, [...trail, key]);
    }
  }
}

async function extractPack(directory, pack, name) {
  const file = path.join(workdir, `${name}.json`);
  const [work, published, source] = await Promise.all([
    readJson(file),
    readJson(path.join(outdir, `${name}.json`)),
    readPack(directory, collections[pack.type]),
  ]);

  // Moo's homebrew is not translated.
  const isHomebrew = (folder) => folder?.includes("(Moo)");
  const folders = [...source.folders.values()].filter((folder) => !isHomebrew(folder)).toSorted();
  const documents = source.documents.filter(
    ({ folder }) => !isHomebrew(source.folders.get(folder)),
  );

  const english = {
    label: pack.label,
    folders: Object.fromEntries(folders.map((folder) => [folder, folder])),
    entries: Object.fromEntries(documents.map((data) => [data._id, fields[pack.type](data)])),
  };
  const result = pair(english, work, published);

  const previous = new Map([...leaves(work)].map(({ trail, en }) => [trail.join(" › "), en]));
  const strings = [...leaves(result)];
  const changed = strings
    .map(({ trail, en, ru }) => ({ key: trail.join(" › "), en, ru }))
    .filter(({ key, en, ru }) => ru && previous.has(key) && previous.get(key) !== en);

  await writeJson(file, result);

  const missing = strings.filter(({ ru }) => !ru).length;
  console.log(`${file}: ${strings.length} strings, ${missing} to translate`);
  for (const { key } of changed) {
    console.log(`  English text changed, check the translation: ${key}`);
  }
}

async function extract([modules, ...only]) {
  if (!modules || !existsSync(modules)) {
    throw new Error(
      "Usage: bun run translate:extract <Foundry Data/modules folder> [module id...]",
    );
  }

  const files = await readdir(outdir);
  const known = new Set(files.map((file) => file.split(".")[0]).filter((id) => id !== "mapping"));
  const ids = [...known].filter((id) => only.length === 0 || only.includes(id));
  const installed = ids.filter((id) => existsSync(path.join(modules, id, "module.json")));

  if (installed.length === 0) {
    throw new Error(`No supported WFRP4e modules found in ${modules}`);
  }

  await mkdir(workdir, { recursive: true });

  for (const id of installed) {
    const { packs = [] } = await readJson(path.join(modules, id, "module.json"));

    for (const pack of packs.filter(({ type }) => type in fields)) {
      const directory = path.join(modules, id, pack.path ?? `packs/${pack.name}`);
      const database = [directory, directory.replace(/\.db$/, "")].find((candidate) =>
        existsSync(path.join(candidate, "CURRENT")),
      );

      if (database) {
        await extractPack(database, pack, `${id}.${pack.name}`);
      } else {
        console.warn(`${id}.${pack.name}: no LevelDB pack in ${directory}, skipped`);
      }
    }
  }

  const absent = ids.filter((id) => !installed.includes(id));
  if (absent.length > 0) {
    console.log(`Not installed: ${absent.join(", ")}`);
  }
}

function setValue(target, trail, value) {
  let node = target;
  for (const key of trail.slice(0, -1)) {
    node[key] ??= {};
    node = node[key];
  }
  node[trail.at(-1)] = value;
}

async function apply() {
  const files = existsSync(workdir) ? await readdir(workdir) : [];
  if (files.length === 0) {
    throw new Error(`${workdir}/ is empty, run "bun run translate:extract" first`);
  }

  for (const name of files.filter((file) => file.endsWith(".json")).toSorted()) {
    const file = path.join(outdir, name);
    const work = await readJson(path.join(workdir, name));
    const published = (await readJson(file)) ?? {};
    const before = JSON.stringify(published);
    let applied = 0;

    // Empty values keep whatever is already published.
    for (const { trail, ru } of leaves(work)) {
      if (hasCyrillic(ru)) {
        setValue(published, trail, ru);
        applied += 1;
      } else if (hasText(ru)) {
        console.warn(`${name}: skipped, no Russian text: ${trail.join(" › ")}`);
      }
    }

    if (JSON.stringify(published) !== before) {
      // Entries go last, a new label or folder list would otherwise follow them.
      const { label, folders, entries, ...rest } = published;
      await writeJson(file, { label, ...rest, folders, entries });
      console.log(`${file}: updated, ${applied} strings translated`);
    }
  }
}

const [command, ...args] = process.argv.slice(2);
const commands = { extract, apply };

if (!commands[command]) {
  throw new Error(`Unknown command "${command ?? ""}", use extract or apply`);
}

try {
  await commands[command](args);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
