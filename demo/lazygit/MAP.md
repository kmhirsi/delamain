# Map of lazygit

The parts of lazygit, from the user inward. The repo has no glossary and no ADRs on layout; the names here follow the [codebase guide](../docs-master/dev/Codebase_Guide.md), and the rules for working on the code are in [AGENTS.md](../AGENTS.md).

## Command line

Starts lazygit: reads the options, finds the repo, sets up config and logging, then runs the UI or answers an option and quits.
Surface: lazygit, with its options and the panel argument
Interface: `pkg/app/entry_point.go`, `pkg/app/app.go`, `pkg/app/types/types.go`, `pkg/ipc/ipc.go`
Tier: front

- **Start**: Parses the options and starts the app. Surface: lazygit [status, branch, log, stash], --path, --work-tree, --git-dir, --filter, --line-range, --blame, --screen-mode, --use-config-dir, --use-config-file, --version, --config, --print-config-dir, --debug, --profile. `main.go`, `pkg/app/entry_point.go` [the options], `pkg/app/entry_point_test.go`, `pkg/app/app.go` [builds the app and runs the UI], `pkg/app/errors.go` [known errors, worded for the user], `pkg/app/exit.go`, `pkg/app/types/types.go` [what the UI is started with]
- **Requests between processes**: Sends a blame or filter request to a lazygit that listens at a Unix socket. Surface: lazygit --listen, lazygit --server. `pkg/ipc/ipc.go`, `pkg/ipc/ipc_test.go`
- **Logs**: Writes the development log and follows it. Surface: lazygit --logs. `pkg/logs/tail/tail.go`, `pkg/logs/tail/logs_default.go`, `pkg/logs/tail/logs_windows.go`, `pkg/logs/logs.go` [makes the logger]

## Terminal UI

The screen the user works in: the panels, the keys, and what each key does.
Surface: the lazygit screen
Interface: `pkg/gui/gui.go`
Tier: front

- **Files panel**: Stages, discards, commits and resets changes. Surface: the Files view. `pkg/gui/controllers/files_controller.go`, `pkg/gui/controllers/working_tree_diff_actions.go`, `pkg/gui/controllers/workspace_reset_controller.go`
- **Merge conflicts**: Picks sides of a conflict. Surface: the merge conflicts view. `pkg/gui/controllers/merge_conflicts_controller.go`
- **Worktrees and submodules**: Adds, enters and removes worktrees and submodules. Surface: the Worktrees and Submodules views. `pkg/gui/controllers/worktrees_controller.go`, `pkg/gui/controllers/submodules_controller.go`
- **Commits panel**: Browses and rewrites commits, and bisects. Surface: the Commits, Reflog and Sub-commits views. `pkg/gui/controllers/local_commits_controller.go`, `pkg/gui/controllers/local_commits_controller_test.go`, `pkg/gui/controllers/basic_commits_controller.go` [keys all commit lists share], `pkg/gui/controllers/reflog_commits_controller.go`, `pkg/gui/controllers/sub_commits_controller.go`, `pkg/gui/controllers/switch_to_sub_commits_controller.go`, `pkg/gui/controllers/bisect_controller.go`, `pkg/gui/controllers/jump_history_controller.go` [back and forward]
- **Commit files and custom patch**: Browses the files of a commit and builds a patch from them. Surface: the Commit files view. `pkg/gui/controllers/commits_files_controller.go`, `pkg/gui/controllers/switch_to_diff_files_controller.go`, `pkg/gui/controllers/commit_diff_actions.go`, `pkg/gui/controllers/custom_patch_options_menu_action.go`
- **Commit message editor**: Edits the summary and description of a commit. Surface: the commit message popup. `pkg/gui/controllers/commit_message_controller.go`, `pkg/gui/controllers/commit_description_controller.go`, `pkg/gui/controllers/commit_message_overlay_controller.go`
- **Branches panel**: Works with branches, remotes, tags and git flow. Surface: the Local branches, Remotes, Remote branches and Tags views. `pkg/gui/controllers/branches_controller.go`, `pkg/gui/controllers/git_flow_controller.go`, `pkg/gui/controllers/remotes_controller.go`, `pkg/gui/controllers/remotes_controller_test.go`, `pkg/gui/controllers/remote_branches_controller.go`, `pkg/gui/controllers/tags_controller.go`
- **Stash panel**: Applies, pops, drops and renames stash entries. Surface: the Stash view. `pkg/gui/controllers/stash_controller.go`
- **Status panel**: Shows the repo and branch, and opens the config and recent repos. Surface: the Status view. `pkg/gui/controllers/status_controller.go`, `pkg/gui/controllers/edit_config_action.go`, `pkg/gui/recent_repos_panel.go`
- **Main view**: Shows the diff or log of the selected item, and acts on its lines. Surface: the main view. `pkg/gui/controllers/main_view_controller.go`, `pkg/gui/controllers/main_view_controller_test.go`, `pkg/gui/controllers/patch_explorer_controller_test.go` [dropping diff prefixes], `pkg/gui/controllers/switch_to_focused_main_view_controller.go`, `pkg/gui/controllers/context_lines_controller.go`, `pkg/gui/controllers/rename_similarity_threshold_controller.go`, `pkg/gui/controllers/toggle_whitespace_action.go`, `pkg/gui/controllers/diff_copy.go`, `pkg/gui/controllers/diff_paths.go`, `pkg/gui/controllers/diff_paths_test.go`, `pkg/gui/main_panels.go`, `pkg/gui/main_view_render.go`, `pkg/gui/pty.go` [runs pagers in a pseudo terminal], `pkg/gui/tasks_adapter.go` [ties views to view tasks], `pkg/gui/tasks_adapter_test.go`
- **Sync and undo**: Pushes, pulls, undoes and redoes. Surface: the push, pull, undo and redo keys. `pkg/gui/controllers/sync_controller.go`, `pkg/gui/controllers/undo_controller.go`
- **Global keys and modes**: The keys that work everywhere, and the diffing, filtering and options menus. Surface: the global keys. `pkg/gui/controllers/global_controller.go`, `pkg/gui/controllers/diffing_menu_action.go`, `pkg/gui/controllers/filtering_menu_action.go`, `pkg/gui/controllers/options_menu_action.go`, `pkg/gui/controllers/screen_mode_actions.go`, `pkg/gui/controllers/quit_actions.go`, `pkg/gui/controllers/shell_command_action.go`, `pkg/gui/global_handlers.go`, `pkg/gui/keybindings.go` [collects all bindings], `pkg/gui/options_map.go` [the key hints at the bottom]
- **Popups**: Menus, confirmations, prompts and suggestions. Surface: the popups. `pkg/gui/controllers/menu_controller.go`, `pkg/gui/controllers/menu_key.go`, `pkg/gui/controllers/confirmation_controller.go`, `pkg/gui/controllers/prompt_controller.go`, `pkg/gui/controllers/suggestions_controller.go`, `pkg/gui/menu_panel.go`, `pkg/gui/editors.go` [typing in text views], `pkg/gui/editors_test.go`
- **Search and filter**: Searches a view or filters a list. Surface: the search prompt. `pkg/gui/controllers/search_controller.go`, `pkg/gui/controllers/search_prompt_controller.go`, `pkg/gui/controllers/filter_controller.go`
- **Command log**: Shows the git commands that lazygit ran. Surface: the command log. `pkg/gui/controllers/command_log_controller.go`, `pkg/gui/command_log_panel.go`, `pkg/gui/extras_panel.go`
- **Custom commands**: Runs the commands the user defined in the config. Surface: the keys set in the config. `pkg/gui/services/custom_commands/client.go`, `pkg/gui/services/custom_commands/handler_creator.go`, `pkg/gui/services/custom_commands/keybinding_creator.go`, `pkg/gui/services/custom_commands/menu_generator.go`, `pkg/gui/services/custom_commands/menu_generator_test.go`, `pkg/gui/services/custom_commands/models.go`, `pkg/gui/services/custom_commands/resolver.go`, `pkg/gui/services/custom_commands/session_state_loader.go`
- **Snake**: The hidden game. Surface: the snake view. `pkg/gui/controllers/snake_controller.go`
- **Moving around**: Selects in lists, scrolls, and goes from panel to panel. Surface: the navigation keys and the mouse. `pkg/gui/controllers/list_controller.go`, `pkg/gui/controllers/list_controller_trait.go`, `pkg/gui/controllers/side_window_controller.go`, `pkg/gui/controllers/jump_to_side_window_controller.go`, `pkg/gui/controllers/vertical_scroll_controller.go`, `pkg/gui/controllers/horizontal_scroll_controller.go`, `pkg/gui/controllers/scroll_off_margin.go`, `pkg/gui/controllers/scroll_off_margin_test.go`
- **App frame**: Creates the views, ties controllers to contexts, lays out the screen and runs the background work. `pkg/gui/gui.go`, `pkg/gui/gui_common.go`, `pkg/gui/controllers.go` [which controllers each context gets], `pkg/gui/context.go`, `pkg/gui/context_config.go`, `pkg/gui/layout.go`, `pkg/gui/layout_test.go`, `pkg/gui/views.go`, `pkg/gui/view_helpers.go`, `pkg/gui/side_panels.go`, `pkg/gui/side_panels_test.go`, `pkg/gui/information_panel.go`, `pkg/gui/background.go` [background fetch and refresh], `pkg/gui/focus_state_file.go`, `pkg/gui/controllers/attach.go`, `pkg/gui/controllers/base_controller.go`, `pkg/gui/controllers/common.go`
- **Requests from other processes**: Accepts the requests that arrive at the socket when the UI is ready for them. `pkg/gui/requests.go`, `pkg/gui/request_gate.go`, `pkg/gui/request_gate_test.go`
- **Test driver**: Lets an integration test drive the running UI. `pkg/gui/gui_driver.go`, `pkg/gui/test_mode.go`, `pkg/gui/test_timeout_norace.go`, `pkg/gui/test_timeout_race.go`, `pkg/gui/dummies.go`

## Installation

Installs the latest release for someone who does not have lazygit yet.
Surface: the install scripts
Tier: front

- **Install scripts**: Download a release and put the program in the user's folder. Surface: install.sh, install.ps1. `install.sh` [macOS, Linux and FreeBSD], `install.ps1` [Windows]

## UI workings

What the panels share: the actions behind the keys, the state of the views, the drawing of rows, and work in the background.
Tier: middle

- **Refresh**: Loads the models again after a change and keeps the selection. `pkg/gui/controllers/helpers/refresh_helper.go`, `pkg/gui/controllers/helpers/refresh_helper_test.go`, `pkg/gui/controllers/helpers/background_commit_load.go`, `pkg/gui/controllers/helpers/background_commit_load_test.go`, `pkg/gui/controllers/helpers/load_sequence.go`, `pkg/gui/controllers/helpers/load_sequence_test.go`, `pkg/gui/controllers/helpers/pending_commit_selection.go`, `pkg/gui/controllers/helpers/pending_commit_selection_test.go`, `pkg/gui/controllers/helpers/commit_list.go`, `pkg/gui/controllers/helpers/commit_graph_helper.go`
- **Commit actions**: Commit, amend, fixup, cherry-pick, bisect and tag. `pkg/gui/controllers/helpers/commits_helper.go`, `pkg/gui/controllers/helpers/commits_helper_test.go`, `pkg/gui/controllers/helpers/amend_helper.go`, `pkg/gui/controllers/helpers/fixup_helper.go`, `pkg/gui/controllers/helpers/fixup_helper_test.go`, `pkg/gui/controllers/helpers/gpg_helper.go`, `pkg/gui/controllers/helpers/commit_message_overlay_helper.go`, `pkg/gui/controllers/helpers/cherry_pick_helper.go`, `pkg/gui/controllers/helpers/bisect_helper.go`, `pkg/gui/controllers/helpers/tags_helper.go`
- **Merge and rebase**: Starts, continues and aborts merges and rebases, and handles their conflicts. `pkg/gui/controllers/helpers/merge_and_rebase_helper.go`, `pkg/gui/controllers/helpers/merge_conflicts_helper.go`
- **Branches and refs**: Checks out, resets to and deletes refs, sets upstreams, and suggests names. `pkg/gui/controllers/helpers/refs_helper.go`, `pkg/gui/controllers/helpers/branches_helper.go`, `pkg/gui/controllers/helpers/upstream_helper.go`, `pkg/gui/controllers/helpers/upstream_helper_test.go`, `pkg/gui/controllers/helpers/host_helper.go` [web links to the hosting service], `pkg/gui/controllers/helpers/sub_commits_helper.go`, `pkg/gui/controllers/helpers/suggestions_helper.go`
- **Working tree and repos**: Commits and opens files, and switches between worktrees and repos. `pkg/gui/controllers/helpers/working_tree_helper.go`, `pkg/gui/controllers/helpers/files_helper.go`, `pkg/gui/controllers/helpers/worktree_helper.go`, `pkg/gui/controllers/helpers/worktree_helper_test.go`, `pkg/gui/controllers/helpers/repos_helper.go`, `pkg/gui/controllers/helpers/repos_helper_test.go`, `pkg/gui/controllers/helpers/record_directory_helper.go`
- **Diff lines and custom patch**: Finds out which line of which file a line in the main view stands for, and acts on the selection. `pkg/gui/controllers/helpers/diff_helper.go`, `pkg/gui/controllers/helpers/diff_line_*.go`, `pkg/gui/controllers/helpers/diff_stat_links.go`, `pkg/gui/controllers/helpers/diff_stat_links_test.go`, `pkg/gui/controllers/helpers/custom_patch_helper.go`
- **Jumps and requests**: Goes to a commit or to the origin of a line, also when another process asks for it. `pkg/gui/controllers/helpers/commit_jump_helper.go`, `pkg/gui/controllers/helpers/line_origin_helper.go`, `pkg/gui/controllers/helpers/requests_helper.go`
- **Layout and status**: Sizes the windows, follows the mouse, and shows modes and running work. `pkg/gui/controllers/helpers/window_arrangement_helper.go`, `pkg/gui/controllers/helpers/window_arrangement_helper_test.go`, `pkg/gui/controllers/helpers/window_helper.go`, `pkg/gui/controllers/helpers/view_helper.go`, `pkg/gui/controllers/helpers/side_panel_resize_helper.go`, `pkg/gui/controllers/helpers/side_panel_sizes.go`, `pkg/gui/controllers/helpers/side_panel_sizes_test.go`, `pkg/gui/controllers/helpers/app_status_helper.go`, `pkg/gui/controllers/helpers/inline_status_helper.go`, `pkg/gui/controllers/helpers/mode_helper.go`, `pkg/gui/controllers/helpers/drag_autoscroller.go`, `pkg/gui/controllers/helpers/drag_autoscroller_test.go`, `pkg/gui/controllers/helpers/mouse_trail.go`, `pkg/gui/controllers/helpers/mouse_trail_test.go`, `pkg/gui/status/status_manager.go`, `pkg/gui/status/status_manager_test.go`
- **Popups and prompts**: Opens popups, asks for credentials, and runs searches. `pkg/gui/popup/popup_handler.go`, `pkg/gui/controllers/helpers/confirmation_helper.go`, `pkg/gui/controllers/helpers/confirmation_helper_test.go`, `pkg/gui/controllers/helpers/credentials_helper.go`, `pkg/gui/controllers/helpers/menu_key.go`, `pkg/gui/controllers/helpers/search_helper.go`, `pkg/gui/controllers/helpers/waiting_search.go`, `pkg/gui/controllers/helpers/waiting_search_test.go`
- **App helpers**: Holds the set of helpers, and the ones for suspending, updating and the game. `pkg/gui/controllers/helpers/helpers.go`, `pkg/gui/controllers/helpers/suspend_resume_helper.go`, `pkg/gui/controllers/helpers/signal_handling.go`, `pkg/gui/controllers/helpers/signal_handling_windows.go`, `pkg/gui/controllers/helpers/update_helper.go`, `pkg/gui/controllers/helpers/snake_helper.go`, `pkg/snake/snake.go` [the rules of the game], `pkg/snake/snake_test.go`
- **Contexts**: The state of each view: its list, selection, title and history. `pkg/gui/context/context.go`, `pkg/gui/context/`
- **Modes**: The state of cherry-picking, diffing, filtering and a marked base commit. `pkg/gui/modes/diffing/diffing.go`, `pkg/gui/modes/`
- **Rows and graph**: Turns models into the rows on the screen, with the commit graph, icons and author colors. `pkg/gui/presentation/commits.go`, `pkg/gui/presentation/`, `pkg/gui/branchstack/branchstack.go` [which branches are stacked below another], `pkg/gui/branchstack/branchstack_test.go`
- **File trees**: Shows files as a tree or a flat list, filtered and collapsed. `pkg/gui/filetree/file_tree.go`, `pkg/gui/filetree/`
- **Conflict parsing**: Finds the conflicts in a file and keeps the one selected. `pkg/gui/mergeconflicts/state.go`, `pkg/gui/mergeconflicts/`
- **Shared UI types**: The types that controllers, helpers and contexts pass to each other. `pkg/gui/types/common.go`, `pkg/gui/types/`
- **View tasks**: Streams the output of a command into a view, as far as the user has scrolled, and stops it when it is no longer needed. `pkg/tasks/tasks.go`, `pkg/tasks/`

## Updates

Finds, downloads and installs a newer release of lazygit.
Interface: `pkg/updates/updates.go`, `pkg/updates/installation.go`, `pkg/updates/build_source.go`
Tier: middle

- **Check for updates**: Decides when to look for a release, and whether it is newer. `pkg/updates/updates.go`, `pkg/updates/updates_test.go`, `pkg/updates/latest_version.go`, `pkg/updates/latest_version_test.go`
- **Install an update**: Finds out how lazygit was installed, and replaces the program. `pkg/updates/install.go`, `pkg/updates/install_test.go`, `pkg/updates/installation.go`, `pkg/updates/installation_test.go`, `pkg/updates/build_source.go`

## Git and system commands

Runs git and other programs, and turns their output into models.
Tier: back
Contract: commands, `pkg/app/daemon/daemon.go`, for Command line

- **All git commands**: Puts the git operations together for one repo, and runs them with retries. `pkg/commands/git.go`, `pkg/commands/git_cmd_obj_builder.go`, `pkg/commands/git_cmd_obj_builder_test.go`, `pkg/commands/git_cmd_obj_runner.go`, `pkg/commands/git_cmd_obj_runner_test.go`
- **Commits**: Creates, amends, reverts and loads commits, their files, the reflog and blame. `pkg/commands/git_commands/commit.go`, `pkg/commands/git_commands/commit_*.go`, `pkg/commands/git_commands/reflog_commit_loader.go`, `pkg/commands/git_commands/reflog_commit_loader_test.go`, `pkg/commands/git_commands/blame.go`, `pkg/commands/git_commands/blame_test.go`
- **Branches, remotes and tags**: Loads and changes refs, and fetches, pulls and pushes. `pkg/commands/git_commands/branch.go`, `pkg/commands/git_commands/branch_*.go`, `pkg/commands/git_commands/ahead_behind.go`, `pkg/commands/git_commands/ahead_behind_test.go`, `pkg/commands/git_commands/main_branches.go`, `pkg/commands/git_commands/ref_ancestry.go`, `pkg/commands/git_commands/ref_ancestry_test.go`, `pkg/commands/git_commands/remote.go`, `pkg/commands/git_commands/remote_*.go`, `pkg/commands/git_commands/tag.go`, `pkg/commands/git_commands/tag_*.go`, `pkg/commands/git_commands/sync.go`, `pkg/commands/git_commands/sync_test.go`, `pkg/commands/git_commands/flow.go`, `pkg/commands/git_commands/flow_test.go`
- **Working tree and stash**: Stages, discards, stashes and loads changes, and handles submodules. `pkg/commands/git_commands/working_tree.go`, `pkg/commands/git_commands/working_tree_test.go`, `pkg/commands/git_commands/file.go`, `pkg/commands/git_commands/file_*.go`, `pkg/commands/git_commands/stash.go`, `pkg/commands/git_commands/stash_*.go`, `pkg/commands/git_commands/submodule.go`, `pkg/commands/git_commands/submodule_test.go`
- **Worktrees and repo**: Finds the paths, state, config and git version of a repo, and handles worktrees. `pkg/commands/git_commands/repo_paths.go`, `pkg/commands/git_commands/repo_paths_test.go`, `pkg/commands/git_commands/enclosing_repo.go`, `pkg/commands/git_commands/enclosing_repo_test.go`, `pkg/commands/git_commands/worktree.go`, `pkg/commands/git_commands/worktree_*.go`, `pkg/commands/git_commands/status.go`, `pkg/commands/git_commands/status_test.go`, `pkg/commands/git_commands/config.go`, `pkg/commands/git_commands/config_test.go`, `pkg/commands/git_commands/version.go`, `pkg/commands/git_commands/version_test.go`
- **Rebase and bisect**: Runs interactive rebases, cherry-picks and bisects, and recovers when git finds a lock. `pkg/commands/git_commands/rebase.go`, `pkg/commands/git_commands/rebase_test.go`, `pkg/commands/git_commands/sequencer.go`, `pkg/commands/git_commands/sequencer_test.go`, `pkg/commands/git_commands/pending_patches.go`, `pkg/commands/git_commands/pending_patches_test.go`, `pkg/commands/git_commands/lock_error_recovery.go`, `pkg/commands/git_commands/lock_error_recovery_test.go`, `pkg/commands/git_commands/bisect.go`, `pkg/commands/git_commands/bisect_info.go`
- **Rebase daemon**: The short run of lazygit that git starts as its editor, to set the todo file of a rebase. `pkg/app/daemon/daemon.go`, `pkg/app/daemon/rebase.go`
- **Diff and patch commands**: Gets diffs and applies patches to commits, the index and the working tree. `pkg/commands/git_commands/diff.go`, `pkg/commands/git_commands/diff_*.go`, `pkg/commands/git_commands/patch.go`, `pkg/commands/git_commands/patch_test.go`
- **Pull requests**: Gets the pull requests of the branches from GitHub, and finds the hosting service of a remote. `pkg/commands/git_commands/github.go`, `pkg/commands/git_commands/github_test.go`, `pkg/commands/git_commands/hosting_service.go`
- **Building git commands**: Puts together the arguments of a git command, and what all operations share. `pkg/commands/git_commands/git_command_builder.go`, `pkg/commands/git_commands/git_command_builder_test.go`, `pkg/commands/git_commands/common.go`, `pkg/commands/git_commands/custom.go`, `pkg/commands/git_commands/deps_test.go`
- **Patches**: Parses, transforms and formats patches, and builds the custom patch. `pkg/commands/patch/patch.go`, `pkg/commands/patch/`
- **Hosting services**: Makes the web links for pull requests and commits. `pkg/commands/hosting_service/hosting_service.go`, `pkg/commands/hosting_service/`
- **Git config**: Reads git config values and keeps them. `pkg/commands/git_config/cached_git_config.go`, `pkg/commands/git_config/`
- **Models**: The commits, branches, files and other things of a repo, as plain data. `pkg/commands/models/commit.go`, `pkg/commands/models/`
- **direnv**: Loads the environment of a repo when lazygit enters it. `pkg/commands/direnv/direnv.go`, `pkg/commands/direnv/direnv_test.go`
- **Running programs**: Starts programs on each system, answers credential requests, and opens files, links and the clipboard. `pkg/commands/oscommands/os.go`, `pkg/commands/oscommands/`

## Terminal library

The in-tree gocui: an event loop with views, keys and the mouse on top of the terminal.
Tier: back

- **Event loop and tasks**: Runs the UI thread, draws the screen, and tracks whether the app is busy. `pkg/gocui/gui.go`, `pkg/gocui/gui_others.go`, `pkg/gocui/gui_windows.go`, `pkg/gocui/task.go`, `pkg/gocui/task_manager.go`, `pkg/gocui/task_manager_test.go`, `pkg/gocui/doc.go`, `pkg/gocui/flush_test.go`, `pkg/gocui/suspend_test.go`, `pkg/gocui/ui_thread_test.go`, `pkg/gocui/user_event_queue_test.go`, `pkg/gocui/block_events_test.go`, `pkg/gocui/last_input_time_test.go`, `pkg/gocui/main_test.go`
- **Views**: Holds the content of a view, with its colors, scrollbar and search. `pkg/gocui/view.go`, `pkg/gocui/view_test.go`, `pkg/gocui/parent_view_test.go`, `pkg/gocui/search_test.go`, `pkg/gocui/scrollbar.go`, `pkg/gocui/scrollbar_test.go`, `pkg/gocui/edge_highlight.go`, `pkg/gocui/edge_highlight_test.go`, `pkg/gocui/attribute.go`, `pkg/gocui/color_scheme.go`, `pkg/gocui/color_scheme_test.go`, `pkg/gocui/escape.go` [parses escape sequences], `pkg/gocui/escape_test.go`
- **Keys, mouse and editing**: Matches keys and clicks to bindings, and edits text. `pkg/gocui/key.go`, `pkg/gocui/key_test.go`, `pkg/gocui/keybinding.go`, `pkg/gocui/edit.go`, `pkg/gocui/text_area.go`, `pkg/gocui/text_area_test.go`, `pkg/gocui/paste_test.go`, `pkg/gocui/double_click_test.go`, `pkg/gocui/intercept_mouse_test.go`, `pkg/gocui/modified_click_test.go`, `pkg/gocui/mouse_binding_test.go`, `pkg/gocui/mouse_capture_test.go`, `pkg/gocui/wheel_axis_lock.go`, `pkg/gocui/wheel_axis_lock_test.go`
- **Screen driver**: Turns tcell events into gocui events. `pkg/gocui/tcell_driver.go`, `pkg/gocui/tcell_driver_test.go`

## Configuration

The user's config with its defaults, and the state lazygit keeps between runs.
Tier: back

- **User config**: The options of the config file, their defaults and their checks. `pkg/config/user_config.go`, `pkg/config/user_config_validation.go`, `pkg/config/user_config_validation_test.go`, `pkg/config/side_panel.go`, `pkg/config/diff_renderer_config_manager.go`, `pkg/config/diff_renderer_config_manager_test.go`, `pkg/config/config_default_platform.go`, `pkg/config/config_linux.go`, `pkg/config/config_windows.go`
- **Config files and state**: Finds, merges and migrates the config files, and saves state.yml and the pull request cache. `pkg/config/app_config.go`, `pkg/config/app_config_test.go`, `pkg/config/app_state.go`, `pkg/config/app_state_test.go`, `pkg/config/file_lock.go`, `pkg/config/file_lock_windows.go`, `pkg/config/github_pull_request_cache.go`, `pkg/config/github_pull_request_cache_test.go`, `pkg/config/dummies.go`
- **Keys, colors and editors**: Reads key names, colors and editor presets from the config. `pkg/config/keybinding.go`, `pkg/config/keybinding_test.go`, `pkg/config/keynames.go`, `pkg/config/keynames_test.go`, `pkg/config/color_patterns.go`, `pkg/config/color_patterns_test.go`, `pkg/config/theme_config.go`, `pkg/config/theme_config_test.go`, `pkg/config/editor_presets.go`, `pkg/config/editor_presets_test.go`

## Foundations

Small helpers that every part builds on.
Tier: back

- **Common dependencies**: The logger, texts and config that most structs carry. `pkg/common/common.go`, `pkg/common/dummies.go`
- **Translations**: The texts of the UI, in English and other languages. `pkg/i18n/english.go`, `pkg/i18n/i18n.go`, `pkg/i18n/i18n_test.go`, `pkg/i18n/translations/`
- **Styles and theme**: Colors and text styles, and the theme made from the config. `pkg/theme/theme.go`, `pkg/theme/`, `pkg/gui/style/`
- **Utilities**: Text, slice, template, YAML and rebase todo helpers. `pkg/utils/utils.go`, `pkg/utils/`
- **Process and environment**: Reads and sets git's environment variables, and cleans up when the process is terminated. `pkg/env/env.go`, `pkg/cleanup/cleanup.go`, `pkg/cleanup/`
- **Links**: The web addresses of the docs and the project. `pkg/constants/links.go`
- **Test helpers**: A fake logger and the setup for deadlock checks in tests. `pkg/fakes/log.go`, `pkg/deadlocktest/deadlocktest.go`

## Integration tests

End-to-end tests that drive the real UI in a repo made for each test.
Surface: just e2e, just e2e-cli, just e2e-tui
Interface: `pkg/integration/types/types.go`, `pkg/integration/components/env.go`
Tier: support

- **Test runners**: Run the tests from the command line, from a UI of their own, or with go test. Surface: just e2e, just e2e-race, just e2e-cli, just e2e-tui. `cmd/integration_test/main.go`, `pkg/integration/clients/cli.go`, `pkg/integration/clients/tui.go`, `pkg/integration/clients/go_test.go`, `pkg/integration/clients/injector/main.go` [the lazygit that runs a test]
- **Test drivers**: The words a test is written in: set up a repo, press keys, check views. `pkg/integration/components/test.go`, `pkg/integration/components/`, `pkg/integration/types/types.go` [what a test and the UI know of each other]
- **Test fixtures**: The git and lazygit config that tests start with. `test/global_git_config`, `test/.gitconfig`, `test/default_test_config/config.yml`, `test/files/pre-push`
- **Test list**: The generated list of all tests. `pkg/integration/tests/tests.go`, `pkg/integration/tests/test_list.go`, `pkg/integration/tests/test_list_generator.go`
- **Commit and rebase tests**: Scenarios that make, move and rewrite commits. `pkg/integration/tests/commit/`, `pkg/integration/tests/interactive_rebase/`, `pkg/integration/tests/cherry_pick/`, `pkg/integration/tests/conflicts/`, `pkg/integration/tests/am/`, `pkg/integration/tests/bisect/`, `pkg/integration/tests/reflog/`, `pkg/integration/tests/skip_hooks/`, `pkg/integration/tests/undo/`
- **Branch and remote tests**: Scenarios with branches, remotes, tags, pushes and pulls. `pkg/integration/tests/branch/`, `pkg/integration/tests/remote/`, `pkg/integration/tests/sync/`, `pkg/integration/tests/tag/`
- **Working tree tests**: Scenarios with files, diffs, patches, stashes, submodules and worktrees. `pkg/integration/tests/file/`, `pkg/integration/tests/main_view/`, `pkg/integration/tests/patch_building/`, `pkg/integration/tests/diff/`, `pkg/integration/tests/stash/`, `pkg/integration/tests/submodule/`, `pkg/integration/tests/worktree/`
- **Navigation tests**: Scenarios that search, filter, jump and move around the screen. `pkg/integration/tests/ui/`, `pkg/integration/tests/filter_and_search/`, `pkg/integration/tests/filter_by_author/`, `pkg/integration/tests/filter_by_path/`, `pkg/integration/tests/blame_from_command_line/`, `pkg/integration/tests/jump_history/`, `pkg/integration/tests/status/`, `pkg/integration/tests/misc/`
- **Config and command tests**: Scenarios with config files, custom commands and shell commands. `pkg/integration/tests/config/`, `pkg/integration/tests/custom_commands/`, `pkg/integration/tests/shell_commands/`
- **Demos and shared steps**: The scenarios recorded for the README, and steps that several tests use. `pkg/integration/tests/demo/`, `pkg/integration/tests/shared/`

## Generators and docs

Makes the reference docs and the config schema from the code, and holds the docs users read.
Surface: just generate
Tier: support

- **Keybinding cheatsheets**: Writes a list of the keys for each language. Surface: just generate. `pkg/cheatsheet/generate.go`, `pkg/cheatsheet/generator.go`, `pkg/cheatsheet/generate_test.go`
- **Config schema and docs**: Writes the JSON schema of the config, and the defaults in the config docs. Surface: just generate. `pkg/jsonschema/generator.go`, `pkg/jsonschema/generate.go`, `pkg/jsonschema/generate_config_docs.go`, `pkg/jsonschema/generate_test.go`, `schema-master/config.json` [for the master branch], `schema/config.json` [for the last release]
- **Language file**: Writes the English texts for Crowdin, and takes over its translations. `cmd/i18n/main.go`, `scripts/update_language_files.sh`
- **Docs**: The docs for users and contributors. `docs-master/` [edited here], `docs/` [copy for the last release], `scripts/update_docs_for_release.sh`

## Repo tooling

What contributors and maintainers run to build, check, record and release lazygit.
Surface: just
Tier: support

- **Recipes and builds**: The commands for daily work, and the places to build in. Surface: just build, just run, just debug, just test, just format. `justfile`, `Makefile`, `Dockerfile`, `.devcontainer/`, `.vscode/`, `flake.nix`, `default.nix`, `shell.nix`
- **Checks**: Format, lint and commit checks, run by hand and in CI. Surface: just check, just lint. `scripts/check_commit.sh`, `scripts/check_filenames.sh`, `scripts/check_for_fixups.sh`, `scripts/gofumpt-check.sh`, `scripts/gofumpt-tool.sh`, `scripts/golangci-lint-shim.sh`, `scripts/run_integration_tests.sh`, `scripts/just_e2e_completion.zsh`, `scripts/bisect.sh`, `.golangci.yml`
- **Demo recordings**: Record the demos as videos for the README. Surface: just demo, just rerecord-demos. `demo/record_demo.sh`, `demo/`, `scripts/record_demo.sh`, `scripts/rerecord_demos.sh`
- **Author color check**: Makes a repo with many authors, to look at their colors. `cmd/author_colors_repo/main.go`
- **Release and dependencies**: Builds releases, previews their notes, and updates modules. `.goreleaser.yml`, `.github/workflows/`, `scripts/preview_release_notes.sh`, `scripts/bump_lazycore.sh`, `scripts/bump_modules.sh`, `go.mod`, `go.sum`, `vendor/`

## Outside

- **git**: The program that lazygit is a screen for. Commands: git. Reads: `status`, `log`, `show`, `diff`, `diff-index`, `blame`, `for-each-ref`, `rev-parse`, `rev-list`, `merge-base`, `ls-files`, `ls-tree`, `ls-remote`, `show-ref`, `cat-file`, `check-attr`, `reflog`, `stash list`, `stash show`, `submodule status`, `worktree list`, `--version`. Changes: `add`, `commit`, `checkout`, `branch`, `merge`, `rebase`, `cherry-pick`, `revert`, `apply`, `tag`, `stash push`, `stash apply`, `stash pop`, `stash store`, `fetch`, `pull`, `push`, `remote`, `bisect`, `flow`, `config`, `submodule add`, `submodule init`, `submodule update`, `submodule sync`, `worktree add`, `reset --soft`, `reset --mixed`, `reset --keep`, `rm`, `update-ref`, `read-tree`, `write-tree`, `hash-object`, `merge-file`, `mergetool`, `commit-graph`. Hard to undo: `reset --hard`, `clean -fd`, `checkout --force`, `checkout -- .`, `push --force`, `push --force-with-lease`, `push --delete`, `branch -D`, `tag -d`, `stash drop`, `commit --amend`, `submodule update --force`, `submodule deinit --force`, `rm --force`, `worktree remove -f`. Door: Git and system commands. Brings in: commit messages, branch names and file contents that others wrote.
- **GitHub**: Where pull requests and lazygit's own releases are. Commands: gh, curl. Packages: `github.com/cli/go-gh/v2/pkg/auth`. Used by: Git and system commands, Updates, Installation, Repo tooling. Reads: pull requests, the latest release, release archives. Changes: the attachments and comments that the demo recording posts, and the releases that CI publishes. Hard to undo: publishing a release, and posting a demo, which makes it public. Brings in: pull request titles, branch names and owners, and the programs that updates install.
- **direnv**: Sets the environment of a folder. Commands: direnv. Reads: `export json`, `status --json`. Changes: `allow`. Door: Git and system commands. Brings in: environment variables from the repo's .envrc, once the user allows it.
- **Editors, openers and shell**: The programs the config names for editing files, opening links and running custom commands. Commands: the user's editor, such as vim, nvim or code; open, xdg-open or start; the user's shell. Used by: Configuration, Git and system commands. Changes: whatever the user's command does.
- **Clipboard**: The system clipboard, or the command the config puts in its place. Packages: `github.com/atotto/clipboard`. Used by: Git and system commands, Integration tests. Reads: `ReadAll`. Changes: `WriteAll`. Brings in: any text the user copied.
- **Terminal**: The screen, keys and mouse. Packages: `github.com/stefanhaller/tcell/v3`. Used by: Terminal library, Configuration, Terminal UI. Brings in: keys, clicks and pasted text.
- **User's files**: The config, the state and the logs of lazygit, in the user's config and state folders. Packages: `github.com/adrg/xdg`. Door: Configuration. Reads: config.yml, state.yml, github_pull_requests.json. Changes: config.yml when it is migrated, state.yml, github_pull_requests.json, development.log.
- **tail**: Follows the development log, except on Windows. Commands: tail. Used by: Command line. Reads: `-f`.
- **Go toolchain**: Builds, tests, formats and lints the code. Commands: go, gofumpt, golangci-lint, just, goreleaser. Used by: Repo tooling, Integration tests, Generators and docs.
- **Recording tools**: Record a demo in a terminal and turn it into a video. Commands: vhs, ttyd, ffmpeg. Used by: Repo tooling.
- **Crowdin**: The site where the translations are made; its files are downloaded by hand. Commands: jq. Used by: Generators and docs. Brings in: translated texts.
