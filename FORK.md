# Chunker-Pregen

A fork of [HiveGamesOSS/Chunker](https://github.com/HiveGamesOSS/Chunker) (MIT licence) with:

- **Container loot carried over to Bedrock**: chest and hopper minecarts keep their items and loot
  tables, and decorated pots keep their loot tables (trial chamber pots).
- **Villagers carried over to Bedrock**: they arrive jobless (nitwits stay nitwits), keep baby/adult and
  their biome look, and pick up new jobs at job sites. Trades and professions are not converted.
- **Chunk pre-generation built into the app**: after you pick a Java world, an optional
  "Pre-generate Chunks" step fills in chunks around a point with the official Minecraft server, with a
  live map. It works on Chunker's own copy of the world, so the original is never changed. Code is in
  `app/electron/src/pregen/`.
- **Pruning on a map**: in Settings → Dimensions/Pruning, Java worlds get a map where you drag boxes
  around the parts to convert (or to leave out), with a live count of kept chunks and the estimated
  Bedrock world size. It edits Chunker's normal pruning settings ("Edit as chunk numbers" shows them).
  Code: `app/electron/src/pregen/public/prune.*` and `dimensionPruningTab.js`.
- **No seam at the edge of a converted world**: converted chunks get the blending version Bedrock
  1.26.70 expects, so the terrain Bedrock generates past the edge continues the Java terrain instead of
  being reshaped.

## Run it

```powershell
.\scripts\dev.ps1
```

This builds the converter if needed (Java 25 or newer), installs the app's packages, and opens the
Chunker app. Close the window and press Ctrl+C in the terminal to stop it.

Build a standalone, portable `Chunker <version>.exe` (needs Java 25 as `JAVA_HOME`; about 6 minutes):

```powershell
$env:JAVA_HOME = 'C:\Program Files\Eclipse Adoptium\jdk-25.0.1.8-hotspot'
.\gradlew.bat :app:build
```

The exe lands in `build\libs\windows\`. It includes its own Java, so it runs on PCs without Java.

Command-line conversion without the app:

```powershell
.\gradlew.bat :cli:shadowJar
java -jar cli\build\libs\chunker-cli-<version>.jar -i "<java world folder>" -o "<output folder>" -f BEDROCK_R26_70
```

## Branches

- `main`: kept equal to upstream Chunker's `main`.
- `feature/container-loot`: the loot and villager conversion.
- `feature/pregen`: the pre-generation step (built on top of `feature/container-loot`).

## When a new Minecraft version comes out

Hive releases a Chunker update for new versions. To bring it into this fork:

```powershell
git fetch upstream
git switch main
git merge --ff-only upstream/main
git push origin main

git switch feature/container-loot
git merge main
git switch feature/pregen
git merge feature/container-loot
git push origin feature/container-loot feature/pregen
```

Then rebuild (`.\gradlew.bat :cli:shadowJar`) and convert a test world. If upstream has not
added the new version yet, Chunker will refuse the world ("unsupported version"), and the update has to
wait for upstream, or the new version's mappings have to be added by hand, which is a bigger job.

Things to check after an update:

- The output format list (`-f`): new Bedrock versions get new names like `BEDROCK_R26_80`.
- Villager groups: compare `minecraft:entity_spawned` in Bedrock's vanilla `entities/villager_v2.json`
  with `BedrockVillagerEntityHandler`; if Mojang renames component groups, update the lists there.
- The pre-gen step downloads the dedicated server for the world's exact version from Mojang, so it
  follows new versions by itself. It needs a Java version at least as new as that server requires.
