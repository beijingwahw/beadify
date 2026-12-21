#!/usr/bin/env bash
# Shared, read-only validation for explicit deployment parameters.
valid_ssh_target(){
  [[ "$1" =~ ^([A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]]
}
valid_origin_ipv4(){
  [[ "$1" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ && "$1" != 0.0.0.0 ]] || return 1
  local -a octets
  local part
  IFS=. read -r -a octets <<< "$1"
  for part in "${octets[@]}"; do
    [[ "$part" =~ ^(0|[1-9][0-9]{0,2})$ ]] && (( 10#$part <= 255 )) || return 1
  done
}
valid_certificate_email(){
  [[ "$1" =~ ^[A-Za-z0-9][A-Za-z0-9._%+-]*@[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,63}$ ]]
}
