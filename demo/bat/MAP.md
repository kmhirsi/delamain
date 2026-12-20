# Map of bat

bat prints files in the terminal with syntax highlighting, line numbers, Git change markers and paging. It is one Rust package with two faces: the bat command and the bat library. This map reads from the user inward. The repo has no glossary and no ADRs on layout, so the names below come from the code. The closest docs are [CONTRIBUTING.md](../CONTRIBUTING.md) and [the guide to syntaxes and themes](../doc/assets.md).

## The command line

The bat command: it reads options, config files and environment variables, then shows files or answers a question about itself.
Surface: bat, bat cache
Tier: front
Contract: commands, src/bin/bat/clap_app.rs, for Build and release
Contract: commands, src/bin/bat/clap_app.rs, for Tests and benchmarks

- **Show files and lists**: Starts a run, picks what was asked for and hands the inputs to the controller. Surface: bat FILE, bat --list-languages, bat --list-themes, bat --diagnostic, bat --acknowledgements. `src/bin/bat/main.rs` (entry point that dispatches every command and flag), `src/bin/bat/input.rs` (makes a file or stdin input with an optional display name), `assets/theme_preview.rs` (sample code shown for each theme in the theme list)
- **Options and help**: Defines every flag and turns the parsed arguments into the config of a run. Surface: bat --help, bat --version. `src/bin/bat/clap_app.rs` (the flags and the cache subcommand), `src/bin/bat/app.rs` (merges arguments, environment and config file into a config)
- **Configuration files**: Finds and reads the system and user config files, and writes a default one. Surface: bat --config-file, bat --generate-config-file, bat --config-dir, bat --cache-dir. `src/bin/bat/config.rs` (reads config files and the BAT variables as arguments), `src/bin/bat/directories.rs` (finds the config and cache folders), `tests/system_wide_config.rs` (tests of the system config file)
- **Custom asset cache**: Loads the user's cached syntaxes and themes, builds the cache on first use and clears it. Surface: bat cache --build, bat cache --clear. `src/bin/bat/assets.rs` (chooses between the cache and the bundled assets)
- **Shell completions**: Prints the completion script of a shell. Surface: bat --completion SHELL. `src/bin/bat/completions.rs` (holds the scripts the build generates)
- **Bug report script**: Collects system and bat details for an issue, after asking for consent. Surface: the diagnostics/info.sh script. `diagnostics/info.sh` (asks, runs the commands and prints the report)
- **Command-line tests**: Run the built command and check what it prints. `tests/integration_tests.rs` (tests of the flags, paging, config and output), `tests/utils/mod.rs` (the shared test helpers), `tests/utils/command.rs` (builds a bat command for a test), `tests/utils/mocked_pagers.rs` (puts fake pagers on the path), `tests/mocked-pagers/` (the fake pagers)

## The library

The bat crate that other Rust programs use to print highlighted text.
Surface: the PrettyPrinter API of the bat crate
Interface: `src/lib.rs`
Tier: front

- **Pretty printer**: Offers a builder that sets options, takes inputs and prints them. Surface: PrettyPrinter. `src/pretty_printer.rs` (the builder and its own input type), `src/lib.rs` (the public modules and names of the crate), `tests/test_pretty_printer.rs` (test of the syntax list)
- **Examples**: Small programs that show how to use the library. Surface: cargo run --example NAME. `examples/simple.rs` (prints its own source), `examples/advanced.rs` (prints its own source with more options), `examples/buffer.rs` (prints into a buffer), `examples/cat.rs` (a simple colorized cat), `examples/inputs.rs` (shows the input API), `examples/list_syntaxes_and_themes.rs` (lists the syntaxes and themes), `examples/yaml.rs` (prints a structure as YAML)

## Printing

Runs the inputs through one print job: it opens each one, selects the lines, highlights them and writes them with their decorations.
Interface: `src/controller.rs`, `src/config.rs`, `src/style.rs`, `src/line_range.rs`
Tier: middle

- **Print job**: Opens each input, finds its Git changes, picks a printer and feeds it the lines. `src/controller.rs` (the loop over inputs and lines), `src/config.rs` (the settings of a run)
- **Line printer**: Writes the header, the highlighted and wrapped lines, and the footer. `src/printer.rs` (the plain printer and the interactive printer), `src/decorations.rs` (the line number, Git change and grid columns), `tests/number_nonblank_changes.rs` (test of numbering with Git change markers)
- **Style components**: Parses the style option and says which parts of the decoration are shown. `src/style.rs` (the components and the rules to combine them)
- **Line ranges**: Parses line ranges and says whether a line is in one. `src/line_range.rs` (the ranges to show and the ranges to highlight)

## Syntaxes and themes

Holds the syntax definitions and themes, and decides which of them fits a file and a terminal.
Interface: `src/assets.rs`, `src/assets/assets_metadata.rs`, `src/syntax_mapping.rs`, `src/theme.rs`
Tier: back
Contract: files on disk, src/assets/build_assets.rs, for The command line

- **Asset loading**: Loads syntaxes and themes from the binary or the cache and finds the syntax of an input. `src/assets.rs` (the highlighting assets and syntax detection), `src/assets/lazy_theme_set.rs` (loads a theme only when it is used), `src/assets/serialized_syntax_set.rs` (holds the syntax set until it is needed), `tests/assets.rs` (checks that all themes are present), `tests/no_duplicate_extensions.rs` (checks that no two syntaxes claim an extension)
- **Cache building**: Turns a folder of syntax and theme sources into the binary cache files. `src/assets/build_assets.rs` (builds and writes the sets), `src/assets/build_assets/acknowledgements.rs` (collects the licence texts), `src/assets/assets_metadata.rs` (records the bat version that built the cache)
- **Syntax mapping**: Maps file name patterns to a syntax. `src/syntax_mapping.rs` (the built-in and custom mappings), `src/syntax_mapping/builtin.rs` (includes the mappings the build generates), `src/syntax_mapping/ignored_suffixes.rs` (strips suffixes such as backup endings before a lookup), `src/syntax_mapping/builtins/` (the mapping rules by platform)
- **Theme choice**: Picks a theme from the options and the dark or light colors of the terminal. `src/theme.rs` (the theme options and color scheme detection)
- **Bundled assets**: The syntax and theme sources, and the binary files compiled into bat. `assets/syntaxes.bin` (the packed syntaxes), `assets/themes.bin` (the packed themes), `assets/acknowledgements.bin` (the packed licence texts), `assets/syntaxes/` (the syntax sources), `assets/themes/` (the theme sources), `assets/patches/` (local changes to the sources)

## Input and Git changes

Opens what is to be printed and finds which of its lines changed in Git.
Tier: back

- **Inputs**: Opens a file, stdin or a reader and reads it line by line. `src/input.rs` (the input, its description and its reader)
- **Input preprocessor**: Runs the user's LESSOPEN and LESSCLOSE commands on an input when that optional feature is built in. `src/lessopen.rs` (runs the commands and reads their result)
- **Git changes**: Compares a file with the Git index and marks the added, modified and removed lines. `src/diff.rs` (the line changes of a file)

## Paging and output

Sends the printed text to a pager or to stdout.
Interface: `src/output.rs`, `src/paging.rs`
Tier: back

- **Output**: Starts the pager, or falls back to stdout, and gives a handle to write to. `src/output.rs` (the output types, including the built-in pager), `src/paging.rs` (when to page)
- **Pager choice**: Finds which pager to run and with which arguments. `src/pager.rs` (reads the pager from the config and the environment), `src/less.rs` (finds the version of less)

## Terminal text

Makes text safe and correct for a terminal: control characters, escape sequences, colors and wrapping.
Tier: back

- **Text cleaning**: Expands tabs, shows nonprintable characters and strips or replaces unsafe sequences. `src/preprocessor.rs` (the text transformations), `src/nonprintable_notation.rs` (how nonprintable characters and binary files are shown)
- **Escape sequences and colors**: Parses ANSI sequences, tracks the active style and writes colored text. `src/vscreen.rs` (the sequence parser and the style state), `src/terminal.rs` (turns theme colors into terminal colors)
- **Wrapping mode**: Names the ways a long line can be wrapped. `src/wrapping.rs` (the wrapping modes)

## Errors and warnings

The error type and the messages that every other part uses.
Interface: `src/error.rs`, `src/macros.rs`
Tier: back

- **Errors and warnings**: Defines the errors and prints errors and warnings with a colored prefix. `src/error.rs` (the error type and the default handler), `src/macros.rs` (the warning macro)

## Build and release

Generates code and documents at compile time, refreshes the bundled assets, and checks and publishes releases.
Surface: the assets/create.sh script
Tier: support
Contract: files on disk, build/syntax_mapping.rs, for Syntaxes and themes
Contract: files on disk, build/application.rs, for The command line

- **Bundled asset refresh**: Patches the sources, rebuilds the binary assets with bat and reverses the patches. Surface: the assets/create.sh script. `assets/create.sh` (the refresh script a maintainer runs)
- **Build script**: Runs at compile time and turns the mapping rules into Rust code. `build/main.rs` (entry of the build script), `build/syntax_mapping.rs` (generates the built-in syntax mappings)
- **Manual and completion templates**: Fills in the manual page and the shell completions. `build/application.rs` (renders the templates), `build/util.rs` (the template helper), `assets/manual/bat.1.in` (the manual page template), `assets/completions/` (the completion templates)
- **Continuous integration**: Tests each change, builds the packages and publishes a tagged release. `.github/workflows/CICD.yml` (the main workflow), `.github/` (the other workflows and the issue templates), `tests/github-actions.rs` (checks that the final job waits for all the others), `.plumber.yaml` (settings of the workflow checker)
- **Package and toolchain settings**: Names the dependencies, the features and the build settings. `Cargo.toml` (the package manifest), `Cargo.lock` (the locked versions), `Cross.toml` (cross-compilation settings), `.cargo/` (cargo and audit settings), `.gitmodules` (the syntax and theme submodules), `.envrc` (the direnv settings)

## Tests and benchmarks

Checks that cover the whole product, the data they use, and the scripts that maintainers run.
Surface: the scripts under tests
Tier: support

- **Syntax highlighting regression**: Highlights sample files and compares them with the stored results. Surface: the regression_test.sh and update.sh scripts. `tests/syntax-tests/regression_test.sh` (runs the comparison), `tests/syntax-tests/update.sh` (refreshes the stored results), `tests/syntax-tests/create_highlighted_versions.py` (highlights every sample with bat), `tests/syntax-tests/compare_highlighted_versions.py` (compares two result folders), `tests/syntax-tests/source/` (the sample files), `tests/syntax-tests/highlighted/` (the stored results)
- **Custom asset check**: Adds a custom syntax, builds the cache, uses it and clears it. Surface: the test_custom_assets.sh script. `tests/syntax-tests/test_custom_assets.sh` (the steps of the check), `tests/syntax-tests/BatTestCustomAssets.sublime-syntax` (the custom syntax)
- **Style snapshots**: Compare the output of each style combination with a stored snapshot. Surface: the generate_snapshots.py script. `tests/snapshot_tests.rs` (one test for each style), `tests/tester/mod.rs` (sets up a Git repository and runs bat), `tests/snapshots/generate_snapshots.py` (writes the snapshots again), `tests/snapshots/sample.rs` (the sample as committed), `tests/snapshots/sample.modified.rs` (the sample with changes), `tests/snapshots/output/` (the stored snapshots)
- **Speed measurements**: Measure startup and highlighting speed. Surface: the run-benchmarks.sh and find-slow-to-highlight-files.py scripts. `tests/benchmarks/run-benchmarks.sh` (runs the benchmarks and writes a report), `tests/scripts/find-slow-to-highlight-files.py` (finds files that bat highlights slowly), `tests/benchmarks/` (the benchmark inputs)
- **Licence check**: Fails when GPL text is found in the repo. Surface: the license-checks.sh script. `tests/scripts/license-checks.sh` (searches the repo and its submodules)
- **Example files**: The inputs and config files that the command-line tests read. `tests/examples/` (text, encoding, config and regression samples)

## Project documents

What users and contributors read about the project.
Tier: support

- **User documents**: Explain how to install and use bat. `README.md` (the main guide), `doc/` (translations, help texts, the asset guide and the release checklist), `CHANGELOG.md` (the changes by version)
- **Project rules**: Say how to contribute, how to report a security problem and under which licence the code is. `CONTRIBUTING.md` (the contribution guide), `SECURITY.md` (the security policy), `LICENSE-APACHE` (the Apache licence), `LICENSE-MIT` (the MIT licence), `NOTICE` (the copyright notice)

## Outside

- **Pager**: the program that shows long output, less unless the user names another. bat runs it by the path it resolves, with the user's own arguments for other pagers; the diagnostics also ask for its version. Commands: less. Used by: Paging and output, The command line. Reads: `--version`, `-R`, `-F`, `-S`, `-K`, `--no-init`, `--no-lessopen`.
- **Git**: the repository a printed file lives in, and the tool that the scripts and tests run. The product reads the index through the package, while the command is used only by scripts, tests and workflows. Commands: git. Packages: gix. Used by: Input and Git changes, Build and release, Tests and benchmarks. Reads: `config --file`, `grep --recurse-submodules`, `diff -U0`. Changes: `submodule update --init`, `fetch --no-tags --prune --depth=1 origin`, `init`, `config`, `add`, `commit -m`, `sparse-checkout set --cone`, `sparse-checkout disable`. Hard to undo: `checkout --`. Brings in: syntax and theme sources from the repositories of other people.
- **LESSOPEN and LESSCLOSE commands**: the shell commands a user sets to prepare an input and clean up after it. They run only in a build with the lessopen feature, and what they do is up to the user. Packages: execute. Door: Input and Git changes. Brings in: the text the command prints or the file it names.
- **Syntect**: the engine that parses syntaxes and applies themes. Packages: syntect. Used by: Syntaxes and themes, Printing, Terminal text.
- **Terminal**: the screen bat writes to, asked for its colors and features. Packages: terminal-colorsaurus, console. Used by: Syntaxes and themes, The command line, Errors and warnings.
- **macOS preferences**: the system setting for dark or light mode. Packages: plist. Door: Syntaxes and themes.
- **User folders**: the config and cache folders of the user's system, where bat reads its config and custom assets and writes the cache. Packages: etcetera. Used by: The command line.
- **Cargo**: the Rust build tool that the scripts and workflows run. Commands: cargo. Used by: Build and release, Tests and benchmarks. Reads: `metadata --no-deps`, `fmt -- --check`, `clippy`, `check`, `audit`. Changes: `build`, `run`, `test`, `doc`, `install`. Brings in: the source of the packages bat depends on.
- **Patch**: the tool that applies the local changes to the asset sources and takes them back. Commands: patch. Used by: Build and release. Changes: `--strip=0`, `--reverse`.
- **Measurement tools**: the programs that the speed scripts need. Commands: hyperfine, python3, fd, wc. Used by: Tests and benchmarks. Reads: `--warmup`, `--runs`, `--hidden`, `--no-ignore`, `-c`. Changes: `--export-markdown`, `--export-json`.
- **Debian packaging tools**: the programs that build the Debian package in the main workflow. Commands: fakeroot. Used by: Build and release. Changes: `dpkg-deb --build`.
- **GitHub**: the host of the repo, its workflows and its releases. A workflow asks its API who opened a pull request, and a tagged version publishes a release through a workflow action, which is hard to take back. Commands: curl. Used by: Build and release. Reads: `-sSfL`. Brings in: the login of the person who opened the pull request.
- **Winget**: the Windows package index that a tagged release is published to, through a workflow action. Used by: Build and release.
