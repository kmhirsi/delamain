# Map of Hextris

Hextris is a puzzle game that runs in one browser page, with no build step and no server code in this repo. The repo has no glossary and no ADRs on layout yet, so the names below come from the code. The scripts do not import each other: `index.html` loads them in order and they share global names, so a use between parts here is a call to a global function or object of another file.

## Game page

The page the player opens: it starts the game, takes the input, runs the loop and draws every screen.
Surface: the game page (index.html)
Tier: front

- **Page**: Holds the canvas, the buttons, the game over screen and the share links, and loads every script and style. Surface: the game page (index.html). `index.html` (the markup, the script order, the share links and the analytics and ad tags), `style/style.css` (the look of the page and its overlays), `style/fonts/` (the text fonts), `images/` (the button images, store badges, share previews and app icons), `favicon.ico` (the browser tab icon), `manifest.webmanifest` (the name and icons of the installed web app)
- **Controls**: Turns keys, clicks and taps into rotating, speeding up, pausing and restarting. Surface: the keyboard, mouse and touch controls of the game page. `js/input.js` (registers the key combos and button handlers, and maps a click or tap to a rotation)
- **Screens**: Shows and hides the pause message, the game over screen and the high scores, and holds the shared canvas helpers. Surface: the pause and game over screens. `js/view.js` (the overlays, pausing, the scoreboard, and the text and polygon drawing that other files call)
- **Game loop**: Starts, resumes and ends a game, and runs each frame by its game state. Surface: the start screen and the help screen. `js/main.js` (the frame loop, new and resumed games, adding a block, the game over check, the help text and canvas scaling)
- **Startup**: Sets the colors, the desktop or mobile settings and the global state, then opens the start screen. `js/initialization.js` (the global state, the settings, the start button and the page event listeners)
- **Board drawing**: Draws one frame of the board on the canvas. Surface: the board on the game page. `js/render.js` (draws the background, the blocks, the hexagon, the score and the opening instructions), `js/comboTimer.js` (draws the colored lines that show the combo time left)
- **Remote script**: A script with no code in it, under the name the page also loads from the live site. `a.js` (an empty file; `js/main.js` loads the copy at hextris.io)

## Game rules

The rules of the game: the hexagon, the falling blocks, the waves that send them, and the matches that score. The hexagon, the blocks and the score texts also draw themselves, with the canvas and helpers of the Game page.
Tier: middle

- **Hexagon**: The center hexagon that holds the stacked blocks, rotates and catches falling blocks. `js/Hex.js` (its state, rotation, collision, shake and drawing)
- **Blocks**: A block that falls in a lane, attaches to the hexagon and fades out when it is matched. `js/Block.js` (the state and drawing of one block, and the center of a group of blocks)
- **Waves**: Decides when blocks come, in which pattern and color, and how the difficulty grows. `js/wavegen.js` (the block patterns and the difficulty)
- **Game step**: Moves the game forward by one time step. `js/update.js` (moves the blocks, starts the match check and removes deleted blocks)
- **Matching and scoring**: Finds three or more touching blocks of one color, marks them deleted and adds the score with its combo. `js/checking.js` (the flood fill, the combo multiplier and the score), `js/Text.js` (the score text that floats up and fades out)
- **Math**: Small helpers for geometry and chance. `js/math.js` (rotates a point and picks a random whole number)

## Saved games

Keeps the game in progress and the three best scores in the browser, so a player can come back to them.
Interface: `js/save-state.js`
Tier: back

- **Save state**: Turns the running game into text, and writes or clears the saved game and the high scores. `js/save-state.js` (exports the state, writes the high scores, clears the save and tells if there is one)

## Vendored libraries

Third-party code and styles that the repo holds as copies and the page loads.
Tier: support

- **Scripts**: The JavaScript libraries the page loads. `vendor/jquery.js` (page elements, events and fades), `vendor/keypress.min.js` (key combos), `vendor/jsonfn.min.js` (JSON that keeps functions, for the saved game), `vendor/js.cookie.js` (cookies), `vendor/rrssb.min.js` (share buttons), `vendor/hammer.min.js` (touch gestures), `vendor/sweet-alert.min.js` (alert dialogs)
- **Icon font**: Font Awesome, which the canvas uses for the play and arrow symbols. `style/fa/css/font-awesome.min.css` (the copy the page loads), `style/fa/css/font-awesome.css` (the readable copy), `style/fa/fonts/` (the font files)
- **Share button styles**: The look of the share buttons. `style/rrssb.css` (the styles that go with the share button script)

## Project files

What describes, licenses and publishes the repo.
Tier: support

- **Docs and license**: Says what the game is, who made it and how it may be used. `README.md` (the introduction, the authors and the citation), `LICENSE.md` (the license)
- **Repo config**: Settings for git, GitHub and the live domain. `CNAME` (the domain hextris.io), `.github/FUNDING.yml` (the sponsor link), `.gitignore` (the files git leaves out)

## Outside

- **Browser storage**: The local storage of the player's browser, which holds the saved game and the high scores. Used by: Game page, Game rules, Saved games. Reads: `localStorage.getItem`. Changes: `localStorage.setItem`.
- **Score server**: A server at 54.183.184.126 that gets the final score in the address of a request when a game ends. Used by: Game page. Changes: `$.get`.
- **hextris.io**: The live site, from which the page loads a script at start. Used by: Game page. Brings in: the script a.js, which runs in the page.
- **Google Analytics**: The service that counts page views. Used by: Game page. Changes: `send`. Brings in: the analytics script.
- **Google AdSense**: The ad service whose script the page loads. Used by: Game page. Brings in: the ad script and the ads it shows.
- **Google Fonts**: The service that serves the Exo 2 font style. Used by: Game page. Brings in: a stylesheet.
- **Social networks**: Twitter, Facebook and VK, whose share pages open from links with the game or the score. Used by: Game page.
- **App stores**: Google Play and the Apple App Store, which the page links to for the mobile versions. Used by: Game page.
- **GitHub Pages**: The hosting that the README links to as a place to play. Used by: Project files.
