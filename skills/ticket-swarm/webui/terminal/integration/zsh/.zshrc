ZDOTDIR=$DELAMAIN_TERM_ZDOTDIR
if [[ -f "$ZDOTDIR/.zshrc" ]]; then
  . "$ZDOTDIR/.zshrc"
fi
__dl_secret=$DELAMAIN_TERM_MARK
__dl_style=$DELAMAIN_TERM_PROMPT
__dl_own_history=${HISTFILE:-$HOME/.zsh_history}
if [[ -d "$DELAMAIN_TERM_HISTORY" ]]; then
  if [[ -r "$__dl_own_history" ]]; then
    fc -R "$__dl_own_history"
  fi
  HISTFILE="$DELAMAIN_TERM_HISTORY/zsh"
  HISTSIZE=${HISTSIZE:-5000}
  SAVEHIST=5000
  setopt inc_append_history hist_ignore_space
else
  unset HISTFILE
fi
unset DELAMAIN_TERM_MARK DELAMAIN_TERM_PROMPT DELAMAIN_TERM_HISTORY DELAMAIN_TERM_DIR DELAMAIN_TERM_ZDOTDIR __dl_own_history

autoload -Uz add-zsh-hook compinit
zmodload zsh/datetime
zmodload zsh/complist
(( ${+_comps} )) || compinit -u -D
zstyle ':completion:*' menu select
zstyle ':completion:*' list-colors "${(s.:.)LS_COLORS}"
setopt prompt_subst

__dl_mark() {
  builtin printf '\e]6973;%s;%s\a' "$__dl_secret" "$1"
}

__dl_run() {
  __dl_began=$EPOCHREALTIME
  __dl_mark "C;$(builtin printf '%s' "$1" | base64 | tr -d '\r\n')"
}

__dl_before() {
  local code=$?
  local took=0
  if [[ -n $__dl_seen ]]; then
    if [[ -n $__dl_began ]]; then
      took=$(( EPOCHREALTIME - __dl_began ))
      __dl_mark "D;$code"
    else
      code=0
      __dl_mark 'D;'
    fi
  fi
  __dl_seen=1
  __dl_began=
  __dl_mark "P;$PWD"
  local open="%{$(__dl_mark A)%}"
  local shut="%{$(__dl_mark B)%}"
  if [[ $__dl_style == own ]]; then
    [[ $PROMPT == *$__dl_secret* ]] || PROMPT="$open$PROMPT$shut"
    return
  fi
  __dl_branch=$(command git branch --show-current 2>/dev/null)
  __dl_took=
  if (( took >= 2 )); then
    __dl_took="$(builtin printf '%.1f' $took) s"
  fi
  PROMPT="$open%F{blue}"$'\uf07c'"  %B%~%b%f"
  [[ -n $__dl_branch ]] && PROMPT+="  %F{magenta}"$'\uf418''  ${__dl_branch}%f'
  [[ -n $__dl_took ]] && PROMPT+="  %F{yellow}"$'\uf017''  ${__dl_took}%f'
  (( code )) && PROMPT+="  %F{red}"$'\uf00d'"  $code%f"
  PROMPT+=$'\n'"%(?.%F{green}.%F{red})"$'\u276f'"%f $shut"
}

add-zsh-hook preexec __dl_run
precmd_functions=(__dl_before $precmd_functions)
__dl_mark "U;$HOME"
