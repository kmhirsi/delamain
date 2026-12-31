set -g __dl_secret $DELAMAIN_TERM_MARK
set -g __dl_style $DELAMAIN_TERM_PROMPT
set -e DELAMAIN_TERM_MARK
set -e DELAMAIN_TERM_PROMPT
set -e DELAMAIN_TERM_HISTORY
set -e DELAMAIN_TERM_DIR
set -g fish_history delamain

function __dl_mark
    printf '\e]6973;%s;%s\a' $__dl_secret $argv[1]
end

function __dl_run --on-event fish_preexec
    __dl_mark "C;"(printf '%s' $argv[1] | base64 | string join '')
end

function __dl_done --on-event fish_postexec
    __dl_mark "D;$status"
end

function __dl_folder --on-event fish_prompt
    __dl_mark "P;$PWD"
end

if functions -q fish_prompt
    functions -c fish_prompt __dl_own_prompt
end

function __dl_face
    set -l code $argv[1]
    set -l took $argv[2]
    set -l branch (command git branch --show-current 2>/dev/null)
    printf '\e[34m\uf07c  \e[1m%s\e[0m' (prompt_pwd)
    if test -n "$branch"
        printf '  \e[35m\uf418  %s\e[0m' $branch
    end
    if test "$took" -ge 2000 2>/dev/null
        printf '  \e[33m\uf017  %s s\e[0m' (math -s1 "$took / 1000")
    end
    if test $code -eq 0
        printf '\n\e[32m\u276f\e[0m '
    else
        printf '  \e[31m\uf00d  %s\n\u276f\e[0m ' $code
    end
end

function fish_prompt
    set -l code $status
    set -l took $CMD_DURATION
    __dl_mark A
    if test "$__dl_style" = own; and functions -q __dl_own_prompt
        __dl_own_prompt
    else
        __dl_face $code "$took"
    end
    __dl_mark B
end
