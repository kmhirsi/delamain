#!/bin/sh
shell=$(getent passwd "$(id -un)" 2>/dev/null | cut -d: -f7)
shell=${shell:-${SHELL:-/bin/bash}}
case "$shell" in
*/bash)
  exec "$shell" --rcfile "$DELAMAIN_TERM_DIR/integration.bash" -i
  ;;
*/zsh)
  export DELAMAIN_TERM_ZDOTDIR="${ZDOTDIR:-$HOME}"
  export ZDOTDIR="$DELAMAIN_TERM_DIR/zsh"
  exec "$shell" -l -i
  ;;
*/fish)
  exec "$shell" -l -i --init-command "source '$DELAMAIN_TERM_DIR/integration.fish'"
  ;;
*)
  exec "$shell" -l
  ;;
esac
