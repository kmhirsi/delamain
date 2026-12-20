# Map of AstroPaper

AstroPaper is a blog theme that Astro builds into a static site. This map goes from the user inward: the pages a reader opens and the commands the site owner runs, then what they are built on. The repo has no glossary and no ADRs yet; the folder layout is described in the [README](../README.md).

## Pages

The routes of the site: what a reader opens in the browser, and the files that feed readers, crawlers and social sites fetch.
Surface: the site (/)
Tier: front

- **Home**: Shows the intro, the featured posts and the most recent posts. Surface: the home page (/). `src/pages/index.astro`
- **Post list**: Lists all posts, newest first, in numbered pages. Surface: the posts page (/posts). `src/pages/posts/[...page].astro`
- **Post page**: Shows one post with its date, tags, share links, edit link and links to the posts next to it. Surface: a post (/posts/...). `src/pages/posts/[...slug]/index.astro` (renders the post, and holds the browser code for the progress bar, heading links, copy buttons and image lightbox), `src/pages/posts/[...slug]/_components/BackButton.astro` (link back to the page the reader came from), `src/pages/posts/[...slug]/_components/EditPost.astro` (link to edit the post at its source), `src/pages/posts/[...slug]/_components/ShareLinks.astro` (links that share the post), `src/pages/posts/[...slug]/_components/AdjacentPostNav.astro` (links to the previous and next post)
- **Table of contents**: Shows the headings of a post beside it, or behind a floating button on narrow screens. Surface: the table of contents of a post. `src/pages/posts/[...slug]/_components/PostToc.astro` (the list beside the post, which marks the section being read), `src/pages/posts/[...slug]/_components/BackToTopButton.astro` (the floating button, with the list in a popover or a jump to the top), `src/pages/posts/[...slug]/_components/TocList.astro` (the nested list both of them show)
- **Tags**: Lists every tag, and the posts of one tag in numbered pages. Surface: the tags pages (/tags and /tags/...). `src/pages/tags/index.astro` (all tags), `src/pages/tags/[tag]/[...page].astro` (the posts of one tag)
- **Archives**: Lists the posts grouped by date, when the feature is on. Surface: the archives page (/archives). `src/pages/archives/index.astro`, `src/pages/archives/_utils/getPostsByGroupCondition.ts` (groups posts by a key)
- **Search**: Searches the posts in the browser with the Pagefind index of the last build. Surface: the search page (/search). `src/pages/search.astro`
- **About**: Shows the about text from the content folder. Surface: the about page (/about). `src/pages/about.astro`
- **Not found**: Tells the reader that a page does not exist and links home. Surface: the 404 page (/404). `src/pages/404.astro`
- **RSS feed**: Lists the posts for feed readers. Surface: the feed (/rss.xml). `src/pages/rss.xml.ts`
- **Robots file**: Lets crawlers in and points them to the sitemap. Surface: the robots file (/robots.txt). `src/pages/robots.txt.ts`
- **Share images**: Draws the PNG that social sites show for the site, or for a post that has no image of its own. Surface: the share images (/og.png and /posts/.../index.png). `src/pages/og.png.ts` (image of the site), `src/pages/posts/[...slug]/index.png.ts` (image of one post), `src/utils/getFontPathByWeight.ts` (finds the font file of a weight)

## Build commands

The commands the site owner runs to write, build, preview and check the site.
Surface: the scripts of the package manifest (pnpm dev, pnpm build)
Contract: files on disk, `copy-pagefind.mjs`, for Pages
Tier: front

- **Dev, build and preview**: Runs Astro with the site's integrations, Markdown plugins, fonts and languages. Surface: pnpm dev, pnpm build, pnpm preview, pnpm sync, pnpm astro. `package.json` (names the scripts and the packages), `astro.config.ts` (the Astro configuration)
- **Search index copy**: Copies the index Pagefind made from the build output into the public folder, so the dev server and later builds can serve it. Surface: the last step of pnpm build. `copy-pagefind.mjs`
- **Code checks**: Lints and formats the code. Surface: pnpm lint, pnpm format, pnpm format:check. `eslint.config.js` (lint rules), `.prettierrc` (format rules), `.prettierignore` (files the formatter skips)

## Page frame

The layouts, shared components, theme and styles that the pages are put together from.
Tier: middle

- **Document layout**: Writes the HTML document around every page: meta tags, font, theme start-up and page transitions. `src/layouts/Layout.astro` (the document of every page), `src/layouts/PostLayout.astro` (adds the article meta tags and structured data of a post), `public/favicon.svg` (the site icon)
- **Default share image**: Picks the share image of a page that names none: the file in the public folder, or the drawn one. `src/utils/resolveDefaultOgImagePath.ts`, `public/default-og.jpg` (the image the theme ships with)
- **Header and footer**: Shows the site title, the navigation, the theme button and the footer. `src/components/Header.astro`, `src/components/Footer.astro` (the footer with the social links), `src/components/Socials.astro` (icon links to the owner's profiles)
- **Page body**: Frames the content of a list or text page and leads the reader through it. `src/components/Main.astro` (title, description and content, and remembers the page for the back button), `src/components/Breadcrumb.astro` (the path to the current page), `src/components/Pagination.astro` (previous and next page links)
- **Post pieces**: Shows a post, its date or a tag in a list or on a page. `src/components/Card.astro` (a post in a list), `src/components/Datetime.astro` (the date of a post in its timezone), `src/components/Tag.astro` (a link to a tag)
- **Basic pieces**: Holds the small pieces that other components, pages and posts use. `src/components/LinkButton.astro` (a link styled as a button), `src/components/ResponsiveTable.astro` (a scrollable table for MDX posts)
- **Light and dark theme**: Switches the theme, remembers the choice and follows the system setting. `src/scripts/theme.ts`
- **Styles**: Sets the colors, the base styles and the look of the post text. `src/styles/global.css` (entry of the styles), `src/styles/theme.css` (color tokens of the light and dark theme), `src/styles/typography.css` (styles of the post text)
- **Owner's slots**: Gives the site owner three places to add their own markup, which theme updates leave alone. `src/custom/Head.astro` (end of the head of every page), `src/custom/BodyEnd.astro` (end of the body of every page), `src/custom/PostEnd.astro` (after the share links of a post)
- **Icons**: Holds the SVG icons of the interface and of the social sites. `src/assets/icons/`

## Posts

The written content of the site, and the rules for which posts show, in what order and at what address.
Contract: files on disk, `src/content.config.ts`, for Pages
Tier: middle

- **Content schema**: Says where the posts and text pages are and which frontmatter they take. `src/content.config.ts`
- **Content files**: Holds the posts and the about text that the site shows. `src/content/posts/` (the posts, which are also the manual of the theme), `src/content/pages/about.md` (the about text), `src/assets/images/` (images kept outside the posts folder)
- **Which posts show**: Leaves out drafts and posts dated after the build day, and sorts the rest. `src/utils/getSortedPosts.ts` (the visible posts, last updated first), `src/utils/postFilter.ts` (decides whether one post shows), `src/utils/resolveTimezone.ts` (checks a timezone name and falls back to UTC)
- **Tag list**: Collects the tags of the visible posts, each once. `src/utils/getUniqueTags.ts`
- **Post addresses**: Turns file paths, titles and tags into addresses and names. `src/utils/getPostPaths.ts` (the route and the URL of a post), `src/utils/slugify.ts` (turns text into a slug), `src/utils/toTransitionName.ts` (turns text into a valid name for a page transition)

## Markdown

The plugins that change post text while it is rendered, and the heading tree behind each table of contents.
Interface: `src/utils/buildTocTree.ts`, `src/utils/rehypeInlineToc.js`, `src/utils/rehypeTableWrapper.js`, `src/utils/transformers/fileName.js`
Tier: back

- **Heading tree**: Nests the flat list of headings and says whether a post has enough of them for a table of contents. `src/utils/buildTocTree.ts`
- **Render plugins**: Changes tables and code blocks as a post is rendered. `src/utils/rehypeTableWrapper.js` (lets wide tables scroll inside the post), `src/utils/transformers/fileName.js` (puts a file name label on a code block)
- **Written table of contents**: Keeps the deprecated table of contents heading in a post working until v8, and warns about it. `src/utils/rehypeInlineToc.js`, `src/remark-collapse.d.ts` (type stub of a deprecated package)

## Texts

The words of the interface in each language, with English as the fallback.
Interface: `src/i18n/index.ts`
Tier: back

- **Text lookup**: Gives the texts of a language and fills in their placeholders. `src/i18n/index.ts` (finds the texts of a language), `src/i18n/format.ts` (fills placeholders in a text)
- **Languages**: Holds the texts of each language and the shape they share. `src/i18n/lang/en.ts` (the English texts), `src/i18n/types.ts` (the texts a language must have)

## Settings

The choices of the site owner, with defaults filled in, and the base path the site is served from.
Interface: `src/config.ts`, `astro-paper.config.ts`, `src/types/config.ts`, `src/utils/withBase.ts`
Tier: back

- **Site settings**: Holds the site details, features, social links and share links. `src/config.ts` (the settings with defaults, which the app reads), `astro-paper.config.ts` (the file the owner edits, which the Astro configuration also reads), `src/types/config.ts` (the shape of the settings)
- **Base path**: Adds the base path to an address, and strips the base path or the language from one. `src/utils/withBase.ts`

## Project upkeep

The docs, automation and configuration around the code, which are no part of the built site.
Tier: support

- **Continuous integration**: Lints, checks the format and builds on each pull request, and keeps dependencies up to date. `.github/workflows/ci.yml` (the checks), `.github/dependabot.yml` (dependency updates)
- **Containers**: Builds the site into a web server image, or runs the dev server in a container. `Dockerfile` (the built site behind nginx), `compose.yaml` (the dev server), `.dockerignore` (files left out of the image)
- **Packages and tools**: Pins the packages and configures TypeScript, git, releases and the editor. `pnpm-lock.yaml` (exact package versions), `pnpm-workspace.yaml` (pnpm settings), `tsconfig.json` (TypeScript settings), `cz.yaml` (version and changelog rules), `.gitignore` (files git leaves out), `.vscode/` (editor settings and snippets)
- **Project docs**: Tells users and contributors about the theme. `README.md` (introduction, layout and commands), `CHANGELOG.md` (changes of each version), `LICENSE` (the license), `AstroPaper-lighthouse-score.svg` (picture in the README), `.github/CONTRIBUTING.md` (how to contribute), `.github/CODE_OF_CONDUCT.md` (rules of conduct), `.github/FUNDING.yml` (sponsor links), `.github/PULL_REQUEST_TEMPLATE.md` (text of a new pull request), `.github/ISSUE_TEMPLATE/` (forms for a new issue)

## Outside

- **Astro**: the framework that renders the pages, loads the content and runs the dev server. Packages: astro, @astrojs/markdown-remark, @astrojs/mdx, @astrojs/rss, @astrojs/sitemap.
- **Pagefind**: the search tool that indexes the built site and shows the search box. Packages: @pagefind/default-ui. Used by: Build commands, Pages. Changes: `--site`.
- **Google Fonts**: the service that the site's font comes from, through the font provider of Astro. Used by: Build commands. Brings in: font files.
- **Tailwind CSS**: the tool that makes the styles from the class names. Packages: @tailwindcss/vite, tailwindcss, @tailwindcss/typography.
- **Shiki**: the code highlighter, with the transformers for changed and marked lines. Packages: @shikijs/transformers.
- **Satori and sharp**: the libraries that draw the share images and turn them into PNG files. Packages: satori, sharp.
- **GitHub and social sites**: the sites that the edit, profile and share links open in the reader's browser. Used by: Settings, Pages, Page frame.
- **GitHub Actions**: the service that runs the checks on a pull request. Used by: Project upkeep.
- **Docker**: the tool that builds and runs the containers, from the Node, nginx and pnpm images. Used by: Project upkeep.
