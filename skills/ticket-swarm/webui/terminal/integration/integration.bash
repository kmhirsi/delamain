export CHERE_INVOKING=1
if [ -r /etc/profile ]; then
  . /etc/profile
fi
unset CHERE_INVOKING
for __dl_file in "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile" "$HOME/.bashrc"; do
  if [ -r "$__dl_file" ]; then
    . "$__dl_file"
    break
  fi
done
unset __dl_file

__dl_secret=$DELAMAIN_TERM_MARK
__dl_style=$DELAMAIN_TERM_PROMPT
__dl_own_history=${HISTFILE:-$HOME/.bash_history}
if [ -n "$DELAMAIN_TERM_HISTORY" ] && [ -d "$DELAMAIN_TERM_HISTORY" ]; then
  HISTFILE="$DELAMAIN_TERM_HISTORY/bash"
  if [ -r "$__dl_own_history" ]; then
    history -r "$__dl_own_history"
  fi
  if [ -r "$HISTFILE" ]; then
    history -r "$HISTFILE"
  fi
else
  unset HISTFILE
fi
HISTCONTROL=${HISTCONTROL:-ignoreboth}
shopt -s histappend checkwinsize
unset DELAMAIN_TERM_MARK DELAMAIN_TERM_HISTORY DELAMAIN_TERM_DIR DELAMAIN_TERM_PROMPT __dl_own_history

__dl_first=1
__dl_code=0
__dl_began=
__dl_ms=
__dl_branch=
__dl_user_command=("${PROMPT_COMMAND[@]}")

__dl_mark() {
  builtin printf '\e]6973;%s;%s\a' "$__dl_secret" "$1"
}

__dl_find_branch() {
  local dir=$PWD head line
  __dl_branch=
  while :; do
    if [ -d "$dir/.git" ]; then
      head=$dir/.git/HEAD
      break
    fi
    if [ -f "$dir/.git" ]; then
      IFS= read -r line <"$dir/.git"
      head=${line#gitdir: }
      head=${head%$'\r'}
      if [ -n "$WSL_DISTRO_NAME" ] && [[ $head =~ ^([A-Za-z]):(.*)$ ]]; then
        head=/mnt/${BASH_REMATCH[1],,}${BASH_REMATCH[2]}
      elif [[ $head != /* && ! $head =~ ^[A-Za-z]: ]]; then
        head=$dir/$head
      fi
      head=$head/HEAD
      break
    fi
    if [ -z "$dir" ] || [ "$dir" = / ]; then
      return
    fi
    dir=${dir%/*}
  done
  if [ -r "$head" ] && IFS= read -r line <"$head"; then
    line=${line%$'\r'}
    case "$line" in
    'ref: refs/heads/'*) __dl_branch=${line#ref: refs/heads/} ;;
    *) __dl_branch=${line:0:8} ;;
    esac
    __dl_branch=${__dl_branch//[^[:print:]]/}
  fi
}

__dl_took() {
  local ms=$1
  if ((ms < 2000)); then
    __dl_ms=
  elif ((ms < 60000)); then
    __dl_ms="$((ms / 1000)).$((ms % 1000 / 100)) s"
  else
    __dl_ms="$((ms / 60000)) min $((ms % 60000 / 1000)) s"
  fi
}

__dl_before() {
  __dl_code=$?
  __dl_ms=
  if [ -z "$__dl_first" ]; then
    if [ -n "$__dl_began" ]; then
      builtin printf '\e]6973;%s;H;' "$__dl_secret"
      HISTTIMEFORMAT= builtin history 1
      builtin printf '\a'
      if [ -n "$EPOCHREALTIME" ]; then
        __dl_took $(((${EPOCHREALTIME//[^0-9]/} - __dl_began) / 1000))
      fi
    fi
    __dl_mark "D;${__dl_began:+$__dl_code}"
  fi
  __dl_first=
  __dl_began=
  if [ -n "$HISTFILE" ]; then
    builtin history -a
  fi
  return "$__dl_code"
}

__dl_after() {
  local face
  local folder=$PWD
  if [[ ($OSTYPE == msys* || $OSTYPE == cygwin*) && ! $PWD =~ ^/[a-zA-Z](/|$) ]]; then
    folder=$(builtin pwd -W 2>/dev/null || builtin pwd)
  fi
  __dl_mark "P;$folder"
  if [ "$__dl_style" = own ]; then
    if [[ $PS1 != *"$__dl_secret"* ]]; then
      PS1='\[\e]6973;'$__dl_secret';A\a\]'$PS1'\[\e]6973;'$__dl_secret';B\a\]'
    fi
    return
  fi
  __dl_find_branch
  PROMPT_DIRTRIM=0
  if ((${#PWD} > 60)); then
    PROMPT_DIRTRIM=3
  fi
  face='\[\e]6973;'$__dl_secret';A\a\]\[\e[34m\]'$'\uf07c''  \[\e[1m\]\w\[\e[0m\]'
  if [ -n "$VIRTUAL_ENV" ]; then
    face+='  \[\e[33m\]'$'\ue73c''  ${VIRTUAL_ENV##*/}\[\e[0m\]'
  fi
  if [ -n "$__dl_branch" ]; then
    face+='  \[\e[35m\]'$'\uf418''  ${__dl_branch}\[\e[0m\]'
  fi
  if [ -n "$__dl_ms" ]; then
    face+='  \[\e[33m\]'$'\uf017''  ${__dl_ms}\[\e[0m\]'
  fi
  if [ "$__dl_code" = 0 ]; then
    face+='\n\[\e[32m\]'
  else
    face+='  \[\e[31m\]'$'\uf00d''  ${__dl_code}\[\e[0m\]\n\[\e[31m\]'
  fi
  PS1=$face$'\u276f''\[\e[0m\] \[\e]6973;'$__dl_secret';B\a\]'
}

__dl_with_code() {
  return "$__dl_code"
}

__dl_prompt() {
  __dl_before
  local each
  for each in "${__dl_user_command[@]}"; do
    if [ -n "$each" ]; then
      __dl_with_code
      eval "$each"
    fi
  done
  __dl_after
}

__dl_none=x
unset PROMPT_COMMAND
PROMPT_COMMAND='__dl_prompt'
PS0='\[\e]6973;'$__dl_secret';C\a\]${__dl_none:$((__dl_began=${EPOCHREALTIME//[^0-9]/}+0,1)):0}'
PS2='\[\e[90m\]'$'\u2026''\[\e[0m\] '
__dl_mark "U;$HOME"

__dl_words() {
  local tail=$1
  tail=${tail##*[|;&(]}
  tail=${tail#"${tail%%[![:space:]]*}"}
  IFS=$' \t' builtin read -ra __dl_found <<<"$tail"
  if [ -z "$tail" ] || [[ $tail == *[[:space:]] ]]; then
    __dl_found+=('')
  fi
  __dl_tail=$tail
}

__dl_candidates() {
  local command=${__dl_found[0]} spec handler
  local current=${__dl_found[-1]}
  COMPREPLY=()
  if ((${#__dl_found[@]} == 1)); then
    if [[ $current == */* ]]; then
      mapfile -t COMPREPLY < <(compgen -f -- "$current")
    else
      mapfile -t COMPREPLY < <(compgen -A alias -A function -A builtin -A keyword -A command -- "$current" | grep -v '^_' | sort -u | head -n 300)
    fi
    return
  fi
  spec=$(complete -p "$command" 2>/dev/null)
  if [ -z "$spec" ]; then
    if declare -F _completion_loader >/dev/null; then
      _completion_loader "$command" >/dev/null 2>&1
    elif declare -F _comp_complete_load >/dev/null; then
      _comp_complete_load "$command" >/dev/null 2>&1
    fi
    spec=$(complete -p "$command" 2>/dev/null)
  fi
  if [[ $spec =~ -F[[:space:]]+([^[:space:]]+) ]]; then
    handler=${BASH_REMATCH[1]}
    COMP_LINE=$__dl_tail
    COMP_POINT=${#__dl_tail}
    COMP_WORDS=("${__dl_found[@]}")
    COMP_CWORD=$((${#__dl_found[@]} - 1))
    COMP_TYPE=9
    COMP_KEY=9
    "$handler" "$command" "$current" "${__dl_found[-2]}" >/dev/null 2>&1
  fi
  if ((${#COMPREPLY[@]} == 0)); then
    if [[ $command == cd ]]; then
      mapfile -t COMPREPLY < <(compgen -d -- "$current")
    else
      mapfile -t COMPREPLY < <(compgen -f -- "$current")
    fi
  fi
}

__dl_complete() {
  local -a __dl_found
  local __dl_tail each out='' COMP_LINE COMP_POINT COMP_CWORD COMP_TYPE COMP_KEY
  local -a COMP_WORDS COMPREPLY
  __dl_words "${READLINE_LINE:0:READLINE_POINT}"
  __dl_candidates
  for each in "${COMPREPLY[@]:0:300}"; do
    if [[ $each != */ && $each != *' ' ]] && [ -d "${each/#\~/$HOME}" ]; then
      each+=/
    fi
    out+=$each$'\n'
  done
  __dl_mark "K;$(builtin printf '%s' "${__dl_found[-1]}" | base64 | tr -d '\r\n');$(builtin printf '%s' "$out" | base64 | tr -d '\r\n')"
}

bind -x '"\e[24~e": __dl_complete' 2>/dev/null
bind 'set colored-stats on' 2>/dev/null
bind 'set colored-completion-prefix on' 2>/dev/null
bind 'set mark-symlinked-directories on' 2>/dev/null
bind 'set show-all-if-ambiguous on' 2>/dev/null
bind '"\e[1;5C": forward-word' 2>/dev/null
bind '"\e[1;5D": backward-word' 2>/dev/null
if command -v dircolors >/dev/null 2>&1 && [ -z "$LS_COLORS" ]; then
  eval "$(dircolors -b)"
fi
if [ -n "$WSL_DISTRO_NAME" ]; then
  export LS_COLORS="$LS_COLORS:ow=01;34:tw=01;34:"
fi
if ! alias ls >/dev/null 2>&1; then
  alias ls='ls --color=auto'
fi
