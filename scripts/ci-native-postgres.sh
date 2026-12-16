#!/usr/bin/env bash
# Disposable GitHub-hosted CI only; never invoke on Kali or a shared database.
set -Eeuo pipefail
umask 077
[[ "${GITHUB_ACTIONS:-}" == true && -n "${RUNNER_TEMP:-}" && -d "$RUNNER_TEMP" && "$(id -u)" != 0 ]] || { echo CI_ONLY >&2; exit 1; }
port="${1:?port}"; user="${2:?username}"; password="${3:?password}"
major="${4:-16}"
[[ "$major" == 16 || "$major" == 18 ]] || exit 2
[[ "$port" == 15450 || "$port" == 15451 || "$port" == 15452 ]] || exit 2
if [[ "$major" == 18 || "$port" == 15452 ]]; then
 [[ "${RUNNER_ENVIRONMENT:-}" == github-hosted && "$user" == integration_ci && "$password" == integration_ci_local_only && "$port" != 15450 ]] || exit 2
fi
[[ "$user" == core_v2_ci || "$user" == integration_ci ]] || exit 2
[[ "$password" == ci_password_not_for_production || "$password" == integration_ci_local_only ]] || exit 2
bin="/usr/lib/postgresql/$major/bin"
if [[ ! -x "$bin/initdb" ]]; then
 if [[ "$major" == 18 ]]; then
  # PostgreSQL official PGDG repository, only on the disposable Ubuntu 24.04 runner.
  [[ "${RUNNER_ENVIRONMENT:-}" == github-hosted ]] || exit 2
  . /etc/os-release
  [[ "$ID" == ubuntu && "${VERSION_CODENAME:-}" == noble ]] || exit 2
  key="$RUNNER_TEMP/tala-pgdg.asc"
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' https://www.postgresql.org/media/keys/ACCC4CF8.asc -o "$key"
  [[ "$(gpg --batch --show-keys --with-colons "$key" | awk -F: '$1=="fpr"{print $10;exit}')" == B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8 ]] || exit 2
  sudo install -m 0644 "$key" /usr/share/keyrings/tala-pgdg.asc
  printf '%s\n' 'deb [signed-by=/usr/share/keyrings/tala-pgdg.asc] https://apt.postgresql.org/pub/repos/apt noble-pgdg main' | sudo tee /etc/apt/sources.list.d/tala-pgdg.list >/dev/null
 fi
 # Only Ubuntu and the explicitly verified PGDG source are needed here.
 # An unrelated runner vendor repository must not block PostgreSQL setup.
 if [[ "$major" == 18 ]]; then
  apt_sources="$(mktemp -d "$RUNNER_TEMP/tala-apt.XXXXXXXX")"
  chmod 755 "$apt_sources"
  [[ -f /etc/apt/sources.list.d/ubuntu.sources ]] || exit 2
  cp /etc/apt/sources.list.d/ubuntu.sources "$apt_sources/"
  cp /etc/apt/sources.list.d/tala-pgdg.list "$apt_sources/"
  apt_opts=(-o Dir::Etc::sourcelist=/dev/null -o "Dir::Etc::sourceparts=$apt_sources" -o Acquire::Retries=3)
  sudo apt-get "${apt_opts[@]}" update -qq
  sudo apt-get "${apt_opts[@]}" install -y "postgresql-$major" "postgresql-client-$major"
 else
  sudo apt-get -o Acquire::Retries=3 update -qq
  sudo apt-get -o Acquire::Retries=3 install -y "postgresql-$major" "postgresql-client-$major"
 fi
fi
# No service on the target port should be replaced. Fail closed on collision.
if "$bin/pg_isready" -h 127.0.0.1 -p "$port" >/dev/null 2>&1; then echo CI_PORT_IN_USE >&2; exit 1; fi
dir="$(mktemp -d "$RUNNER_TEMP/tala-pg$major.XXXXXXXX")"
printf '%s\n' "$password" > "$dir/pw"
"$bin/initdb" -D "$dir/data" --username="$user" --pwfile="$dir/pw" --auth-host=scram-sha-256 --auth-local=trust --locale=C.UTF-8 >/dev/null
rm "$dir/pw"
"$bin/pg_ctl" -D "$dir/data" -l "$dir/postgres.log" -o "-h 127.0.0.1 -p $port -k $dir" -w start
PGPASSWORD="$password" "$bin/createdb" -h 127.0.0.1 -p "$port" -U "$user" tala_core_v2_test
PGPASSWORD="$password" "$bin/psql" -h 127.0.0.1 -p "$port" -U "$user" -d tala_core_v2_test -v ON_ERROR_STOP=1 -Atc "SELECT inet_server_addr()=inet '127.0.0.1'" | grep -qx t
echo CI_NATIVE_LOOPBACK_PG_READY
