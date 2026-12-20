# Map of Requests

Requests is a Python library that sends HTTP requests. This map lists its parts from the user inward: the Python API, the session that runs a request, the messages and the transport it uses, and the foundations below them. The repo has no glossary and no ADRs on layout, so the names here follow the module docstrings and the docs; the rules for contributors are in `.github/CONTRIBUTING.md`.

## Python API

What a program gets when it imports requests, and the command that describes an installation for a bug report. Programs also import modules of the inner parts by name, such as requests.auth, requests.adapters and requests.exceptions.
Surface: import requests; python -m requests.help
Tier: front

- **Package exports**: Gathers the public names of the library and checks the versions of its dependencies at import. Surface: import requests. `src/requests/__init__.py` (public names, dependency version warnings and the default log handler)
- **Request functions**: Offers one function for each HTTP method, each of which opens a session for a single request. Surface: requests.get, post, put, patch, delete, head, options and request. `src/requests/api.py`
- **Bug report**: Prints the versions of Python, the platform, the TLS library and the dependencies as JSON. Surface: python -m requests.help. `src/requests/help.py`, `tests/test_help.py` (tests of the reported versions)
- **Old package aliases**: Keeps the old requests.packages import paths working for urllib3, idna and the character detector. Surface: import requests.packages. `src/requests/packages.py` (registers the aliases in the module table), `tests/test_packages.py` (tests of the aliases)

## Sessions

Runs a request from start to end: merges settings, prepares the message, picks an adapter, follows redirects and keeps cookies between requests.
Interface: `src/requests/sessions.py`
Tier: middle

- **Session**: Holds the settings, cookies and adapters shared by several requests, and sends each request with its redirects and hooks. `src/requests/sessions.py` (the Session class, redirect handling and the merge of settings)
- **Library behaviour tests**: Check requests, responses, redirects, authentication, cookies and TLS through the public API. `tests/test_requests.py` (the main test suite, across most modules), `tests/test_lowlevel.py` (tests against a raw socket server: chunked bodies, digest authentication, proxies and redirects)

## Messages

The request and the response as objects, with the authentication, cookies and hooks attached to them.
Tier: middle

- **Requests and responses**: Turns the caller's arguments into a prepared request and gives access to the body, text and JSON of a response. `src/requests/models.py` (Request, PreparedRequest and Response)
- **Authentication**: Adds basic, proxy or digest credentials to a prepared request. `src/requests/auth.py` (the authentication handlers and the base class for custom ones)
- **Cookies**: Stores cookies in a dictionary-like jar and moves them between the jar, requests and responses. `src/requests/cookies.py` (the cookie jar and the adapters to the standard library's cookie code)
- **Hooks**: Calls the caller's functions when a response arrives. `src/requests/hooks.py` (the list of hooks and their dispatch), `tests/test_hooks.py` (tests of the dispatch)

## Transport

Sends a prepared request over the network and builds the response from what comes back.
Interface: `src/requests/adapters.py`
Tier: middle

- **HTTP adapter**: Manages connection pools, proxies, TLS checks, timeouts and retries through urllib3, and turns its errors into those of Requests. `src/requests/adapters.py` (BaseAdapter and HTTPAdapter), `tests/test_adapters.py` (test of the request URL)

## Foundations

The helpers, data types, errors and constants that the other parts of the library build on.
Tier: back

- **CA bundle**: Gives the path of the default CA certificate bundle. Surface: python -m requests.certs. `src/requests/certs.py` (takes the path from certifi, and is the place for a packager to change it)
- **Utilities**: Handles proxies from the environment, netrc credentials, default headers, encodings, URLs and header parsing. `src/requests/utils.py` (the shared helper functions), `src/requests/_internal_utils.py` (string conversion and header validation with few dependencies), `tests/test_utils.py` (tests of the helpers)
- **Data structures**: Provides the case-insensitive dictionary used for headers and the lookup object used for status codes. `src/requests/structures.py` (CaseInsensitiveDict and LookupDict), `tests/test_structures.py` (tests of both)
- **Status codes**: Maps readable names to HTTP status codes. `src/requests/status_codes.py` (the table behind requests.codes)
- **Exceptions**: Defines the errors and warnings that the library raises. `src/requests/exceptions.py` (the tree under RequestException)
- **Compatibility**: Gives one import place for standard library names, the JSON library and the character detector. `src/requests/compat.py` (kept for backwards compatibility)
- **Types**: Defines the type aliases, protocols and type guards used inside the library. `src/requests/_types.py` (internal types, not public), `src/requests/py.typed` (marks the package as typed)
- **Version**: Holds the version, author and license data of the package. `src/requests/__version__.py` (the version that the build and the user agent read)

## Test support

Servers, certificates, fixtures and helpers that the tests of the other parts share.
Interface: `tests/testserver/server.py`, `tests/utils.py`, `tests/compat.py`, `tests/__init__.py`
Contract: files on disk, `tests/certs/`, for Sessions
Tier: support

- **Test server**: Runs a small socket or TLS server in a thread so a test can control the raw reply. `tests/testserver/server.py` (Server, TLSServer and the socket reader), `tests/testserver/__init__.py` (package marker), `tests/test_testserver.py` (tests of the server itself)
- **Fixtures and helpers**: Set up httpbin URLs, a clean proxy environment and a server without a subject alternative name. `tests/conftest.py` (pytest fixtures), `tests/utils.py` (temporary change of environment variables), `tests/compat.py` (string helpers kept from Python 2), `tests/__init__.py` (warning setup for the test package)
- **Test certificates**: Hold the valid, expired and client certificates used by the TLS tests. `tests/certs/README.md` (what each set is for), `tests/certs/`

## Documentation

The manual and API reference, built as a website, and the project documents at the root of the repo.
Surface: make docs
Tier: support

- **Site build**: Configures Sphinx and builds the pages. Surface: make docs. `docs/conf.py` (Sphinx settings; imports requests for its version), `docs/Makefile` (build targets), `docs/make.bat` (build targets on Windows), `docs/requirements.txt` (packages for the build), `docs/.nojekyll` (turns off Jekyll on a static host), `.readthedocs.yaml` (hosted build settings)
- **Site look**: Sets the sidebar, styles and code colours of the pages. `docs/_templates/sidebar.html` (logo and links), `docs/_static/custom.css` (style changes), `docs/_static/requests-sidebar.png` (sidebar logo), `docs/_themes/flask_theme_support.py` (code highlighting style), `docs/_themes/LICENSE` (license of the theme code), `docs/_themes/.gitignore` (ignored theme files)
- **Manual pages**: Explain how to install, use and contribute to the library. `docs/index.rst` (home page), `docs/api.rst` (API reference), `docs/user/` (user guide), `docs/community/` (support, releases and related packages), `docs/dev/` (contributor guide)
- **Project documents**: Introduce the project and record its history, authors and license. `README.md` (introduction), `HISTORY.md` (release history), `AUTHORS.rst` (contributors), `LICENSE` (license), `NOTICE` (copyright notice)
- **Logos**: Keep the source images of the project and its sponsors. `ext/requests-logo.svg` (main logo), `ext/`

## Build and project upkeep

The package settings, checks, release and issue automation that maintainers use.
Surface: make init, make test, make ci, make coverage, make test-readme, make publish
Tier: support

- **Developer commands**: Install the development tools, run the tests and publish by hand. Surface: the make targets. `Makefile` (one target for each task), `requirements-dev.txt` (development packages), `tox.ini` (test runs across Python versions), `.coveragerc` (coverage settings)
- **Packaging**: Describes the package and its dependencies for the build. `pyproject.toml` (metadata, dependencies and tool settings), `setup.py` (stops on an old Python, then runs setuptools), `MANIFEST.in` (extra files for the source archive)
- **Automated checks**: Run the tests, linting, type checks and security scans on GitHub. `.github/workflows/run-tests.yml` (tests across versions and dependency sets), `.github/workflows/lint.yml` (pre-commit hooks), `.github/workflows/typecheck.yml` (pyright), `.github/workflows/codeql-analysis.yml` (code scan), `.github/workflows/zizmor.yml` (workflow scan), `.pre-commit-config.yaml` (hook list), `.github/dependabot.yml` (dependency updates)
- **Release**: Builds the distributions and publishes them to PyPI when a version tag is pushed. `.github/workflows/publish.yml` (also publishes to Test PyPI on request)
- **Issue upkeep**: Closes and locks issues by label or age and gives contributors the templates and policies. `.github/workflows/close-issues.yml` (closes questions and feature requests by label), `.github/workflows/lock-issues.yml` (locks inactive issues), `.github/ISSUE_TEMPLATE.md` (default template), `.github/ISSUE_TEMPLATE/` (templates by kind), `.github/CONTRIBUTING.md` (contribution rules), `.github/CODE_OF_CONDUCT.md` (conduct rules), `.github/SECURITY.md` (security reports), `.github/AI_POLICY.md` (policy on AI use), `.github/CODEOWNERS` (reviewers), `.github/FUNDING.yml` (funding links)
- **Repository settings**: Tell git which files to ignore and which commits to skip in blame. `.gitignore` (ignored files), `.git-blame-ignore-revs` (skipped commits)

## Outside

- **HTTP servers and proxies**: the remote systems that requests go to. Used by: Transport. Door: Transport. Brings in: response headers, cookies, redirects and bodies written by the remote server.
- **urllib3**: the HTTP library that opens connections, pools them, retries and encodes multipart bodies. Packages: urllib3.
- **certifi**: the package that holds the default CA certificates. Packages: certifi. Door: Foundations.
- **idna**: the package that encodes international domain names. Packages: idna.
- **Character detectors**: the packages that guess the encoding of a response body. Packages: charset_normalizer, chardet.
- **PySocks**: the optional package that urllib3 uses for SOCKS proxies. Used by: Transport.
- **pyOpenSSL and cryptography**: optional TLS packages, used as a fallback without SNI support and named in the bug report. Packages: OpenSSL, cryptography.
- **simplejson**: an optional JSON library used in place of the standard one when installed. Packages: simplejson.
- **User's machine settings**: the proxy and CA bundle environment variables, the netrc file and the Windows proxy registry keys. Used by: Foundations, Sessions. Brings in: credentials, proxy addresses and certificate paths set on the machine.
- **Test tools**: pytest, the httpbin test service and the trustme certificate maker. Packages: pytest, trustme. Used by: Sessions, Foundations, Messages, Test support, Build and project upkeep.
- **Sphinx and Read the Docs**: the tool that builds the documentation site, its highlighter and its host. Packages: pygments. Used by: Documentation.
- **Build and check tools**: setuptools, build, tox, pre-commit and pyright, which package and check the code. Packages: setuptools. Used by: Build and project upkeep.
- **PyPI**: the package index that receives releases, through twine in the Makefile and a publish action on GitHub. Used by: Build and project upkeep. Hard to undo: `twine upload`.
- **GitHub**: the host of the repo, its issues and its workflows, reached through the gh command and actions. Used by: Build and project upkeep. Changes: `issue close`, `issue lock`.
- **git**: the version control tool that the release and code scan workflows call. Used by: Build and project upkeep. Reads: `log`. Changes: `checkout`.
