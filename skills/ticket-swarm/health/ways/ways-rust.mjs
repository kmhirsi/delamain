import { LEXES } from '../architecture/code-mask.mjs';
import { FIXED, SAVED_LOGIN, SHELL_NAMED, sqlIn } from './ways-common.mjs';

const RUNS = /\b(?:process|argmax|async_process)::(?:Command\b|\{[^}]*\bCommand\b)/u;
const CLAP_COMMAND = /\bclap::(?:Command\b|\{[^}]*\bCommand\b)/u;

const WAYS_IN = [
  { way: 'port', test: /\b(?:Tcp|Unix)Listener::bind\s*\(|\bUdpSocket::bind\s*\(|\bHttpServer::new\s*\(/gu },
  { way: 'port', test: /\bServer::builder\s*\(/gu, needs: /\btonic\b/u },
  { way: 'route', test: /\.route\s*\(\s*"/gu, needs: /\b(?:axum|actix_web|warp|poem)\b/u },
  {
    way: 'route',
    test: /\bweb::resource\s*\(|\.route\s*\(\s*&?[\w.]+\s*,\s*(?:web::)?(?:get|post|put|patch|delete|any)\s*\(/gu,
    needs: /\b(?:axum|actix_web)\b/u,
  },
  {
    way: 'route',
    test: /#\s*\[\s*(?:get|post|put|patch|delete)\s*\(\s*"/gu,
    needs: /\b(?:actix_web|rocket|poem)\b/u,
  },
  { way: 'route', test: /\bservice_fn\s*\(/gu, needs: /\bhyper(?:_util)?::/u },
  { way: 'route', test: /\bimpl\s*(?:<[^{]*?>\s*)?(?:\w+::)*Service\s*<\s*(?:\w+::)*Request\b/gu },
  { way: 'route', test: /\bwarp::path!?\s*\(/gu },
  { way: 'message', test: /\.on_upgrade\s*\(|\baccept_async\s*\(/gu },
  { way: 'args', test: /#\s*\[\s*derive\s*\([^)]*\b(?:Parser|StructOpt)\b/gu, needs: /\b(?:clap|structopt)\b/u },
  { way: 'args', test: /(?<!::\s*)\bCommand::new\s*\(/gu, needs: CLAP_COMMAND },
  { way: 'args', test: /\bclap::(?:Command|App)::new\s*\(/gu },
  { way: 'args', test: /\benv::args(?:_os)?\s*\(/gu },
  {
    way: 'file',
    test: /\b(?:File|NamedFile)::(?:open|create)(?:_async)?\s*\(|\bfs::(?:read|read_to_string|write)\s*\(/gu,
    skip: FIXED,
  },
  { way: 'env', test: /\benv::vars?(?:_os)?\s*\(/gu },
];

const WAYS_OUT = [
  { way: 'out', test: /\breqwest::(?:blocking::)?(?:get|Client(?:Builder)?::(?:new|builder|default))\s*\(/gu },
  {
    way: 'out',
    test: /(?<!::\s*)\bClient(?:Builder)?::(?:new|builder|default)\s*\(/gu,
    needs: /\b(?:reqwest|hyper|hyper_util|awc|isahc)::/u,
  },
  { way: 'out', test: /\bureq::(?:get|post|put|patch|delete|head|request|agent|Agent::\w+)\s*\(/gu },
  { way: 'out', test: /\bTcpStream::connect\w*\s*\(|(?<!fn )\bconnect_async\s*\(/gu },
  { way: 'login', test: /\bkeyring::Entry\b|\bnetrc::\w+/gu },
  SAVED_LOGIN,
];

const ANSWERS = [
  {
    way: 'sql',
    test: /\b(?:query\w*|execute\w*|prepare\w*|batch_execute|simple_query)(?:::<[^>]*>)?\s*\(/gu,
    given: sqlIn('\\s*&?\\s*format!\\s*\\('),
  },
  { way: 'html', test: /\bPreEscaped\s*\(/gu, skip: FIXED },
  { way: 'html', test: /(?<![\w<])Html\s*\(/gu, needs: /\baxum\b/u, given: /\bformat!/u },
  {
    way: 'path',
    test: /\b(?:File|NamedFile)::(?:open|create)(?:_async)?\s*\(|\bfs::(?:read\w*|write|remove_file)\s*\(|\.(?:join|push)\s*\(/gu,
    given: /\breq(?:uest)?\s*\.\s*(?:uri|path|match_info)\s*\(/u,
  },
  { way: 'unpack', test: /\bZipArchive::new\s*\(/gu },
  { way: 'unpack', test: /\bArchive::new\s*\(/gu, needs: /\btar::/u },
  { way: 'tls', test: /\.danger_accept_invalid_(?:certs|hostnames)\s*\(\s*(?!false\b)/gu },
  { way: 'tls', test: /\bSslVerifyMode::NONE\b/gu },
];

const DANGERS = [
  { way: 'shell', test: /\bCommand::new\s*\(/gu, needs: RUNS, given: SHELL_NAMED },
  { way: 'command', test: /\bprocess::Command::new\s*\(/gu, skip: SHELL_NAMED },
  { way: 'command', test: /(?<!::\s*)\bCommand::new\s*\(/gu, needs: RUNS, not: CLAP_COMMAND, skip: SHELL_NAMED },
  { way: 'command', test: /\bcmd!\s*\(|\bduct::cmd\s*\(/gu, needs: /\bduct\b/u },
  { way: 'memory', test: /\bunsafe\s*(?:\{|fn\b|impl\b|extern\b)/gu },
];

export const RUST = {
  lex: LEXES.rust,
  drop: /#\s*\[\s*(?:cfg\s*\(\s*(?:all\s*\(\s*)?test\b|(?:\w+::)*test\b)[^\]]*\]\s*[^;{}]*\{/gu,
  rules: [...WAYS_IN, ...WAYS_OUT, ...DANGERS, ...ANSWERS],
};
