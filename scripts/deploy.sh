#!/usr/bin/env bash
# Deploy the current checkout using the repository's Docker Compose configuration.
set -Eeuo pipefail
umask 077

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
mode=deploy
dry_run=false
confirm_reset=false
https=false
project_name=""
registry=""
backup_dir="$ROOT_DIR/.data/deploy-backups"
phase=arguments
backup_path=""
backup_verified=false

usage() {
  cat <<'HELP'
用法：bash scripts/deploy.sh [deploy|reset-db] [选项]

  deploy                  部署当前工作区，保留数据库（默认）
  reset-db                备份后删除整个数据库，重新迁移、初始化并部署
  --dry-run               只显示计划，不调用 Docker、不修改文件
  --confirm-reset         明确同意 reset-db 清除全部数据库数据，供自动化使用
  --https                 启动 Compose 的 https 配置（Caddy）
  --project-name NAME     使用已有 Compose 项目名，否则沿用 Compose 配置
  --npm-registry URL      镜像构建时使用指定 npm 镜像源
  --backup-dir PATH       备份目录，默认仓库的 .data/deploy-backups
  -h, --help              显示帮助

使用根目录 docker-compose.yml 和 .env；不拉取 Git、不修改 .env。
reset-db 删除内容、管理员会话、后台配置、样本、Prompt 草稿和评测记录。
保留上传文件、Docker 数据卷及证书；管理员密码仍来自 .env。
HELP
}

die() { printf '错误：%s\n' "$*" >&2; exit 1; }
need_value() { [[ $# -ge 2 && -n "$2" && "$2" != --* ]] || die "$1 缺少参数"; }

if [[ ${1:-} == deploy || ${1:-} == reset-db ]]; then mode="$1"; shift; fi
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) dry_run=true; shift ;;
    --confirm-reset) confirm_reset=true; shift ;;
    --https) https=true; shift ;;
    --project-name) need_value "$@"; project_name="$2"; shift 2 ;;
    --npm-registry) need_value "$@"; registry="$2"; shift 2 ;;
    --backup-dir) need_value "$@"; backup_dir="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) die "未知参数：$1；请使用 --help" ;;
  esac
done
[[ "$mode" == reset-db || "$confirm_reset" == false ]] || die '--confirm-reset 只能与 reset-db 一起使用'
[[ -z "$project_name" || "$project_name" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die 'Compose 项目名格式不正确'

cd -- "$ROOT_DIR"
[[ -f docker-compose.yml ]] || die '找不到 docker-compose.yml'
[[ -f .env ]] || die '请先按 docs/deploy.md 创建根目录 .env'
compose=(docker compose --project-directory "$ROOT_DIR" --env-file "$ROOT_DIR/.env" -f "$ROOT_DIR/docker-compose.yml")
if [[ -n "$project_name" ]]; then compose+=(--project-name "$project_name"); fi
if [[ "$https" == true ]]; then compose+=(--profile https); fi
build=(build)
if [[ -n "$registry" ]]; then build+=(--build-arg "NPM_REGISTRY=$registry"); fi
build+=(setup api worker web)

printf '仓库：%s\n操作：%s\n备份：%s\n' "$ROOT_DIR" "$mode" "$backup_dir"
printf 'Compose 项目：%s\n' "${project_name:-${COMPOSE_PROJECT_NAME:-沿用 docker-compose.yml / .env 配置}}"
if [[ "$mode" == reset-db ]]; then
  printf '重置范围：整个 Compose db 服务的 POSTGRES_DB，包括样本、Prompt 草稿和评测记录。\n'
fi

if [[ "$dry_run" == true ]]; then
  printf '预览：构建镜像 → 启动并等待数据库 → 按 Compose 退出宽限停止 API/worker/web/setup\n'
  printf '预览：备份数据库和本地附件并验证备份\n'
  if [[ "$mode" == reset-db ]]; then printf '预览：删除并重建数据库（实际执行需要确认）\n'; fi
  printf '预览：运行现有 setup 迁移与初始化 → 启动服务 → 检查网页/API 健康和 worker 状态\n'
  if [[ "$https" == true ]]; then printf '预览：启动 Caddy\n'; fi
  exit 0
fi

command -v docker >/dev/null || die '需要 Docker 和 Compose v2'
command -v tar >/dev/null || die '需要 tar 验证附件备份'
"${compose[@]}" version >/dev/null
# Validate without printing the expanded environment, which contains credentials.
"${compose[@]}" config --quiet
if [[ "$mode" == reset-db && "$confirm_reset" == false ]]; then
  [[ -t 0 ]] || die '非交互环境重置必须显式传入 --confirm-reset'
  read -r -p '输入 RESET 确认清空上述数据库，其他输入取消：' answer
  [[ "$answer" == RESET ]] || die '已取消，不执行部署或重置'
fi

on_error() {
  local status=$?
  printf '\n操作失败，阶段：%s（退出码 %s）。\n' "$phase" "$status" >&2
  if [[ "$backup_verified" == true ]]; then
    printf '已验证的备份：%s\n' "$backup_path" >&2
  elif [[ -n "$backup_path" ]]; then
    printf '备份未完成，不能用于恢复：%s\n' "$backup_path" >&2
  fi
  printf '脚本不会自动恢复数据库或启动旧服务；请检查错误后重跑。\n' >&2
  exit "$status"
}
trap on_error ERR

phase=build
"${compose[@]}" "${build[@]}"
phase=database-ready
"${compose[@]}" up -d --wait --wait-timeout 180 db
db_name="$("${compose[@]}" exec -T db sh -eu -c 'printf "%s" "$POSTGRES_DB"')"
[[ -n "$db_name" && "$db_name" != postgres && "$db_name" != template0 && "$db_name" != template1 ]] || die '拒绝操作空数据库名或 PostgreSQL 系统数据库'
printf '目标数据库：%s\n' "$db_name"

phase=stop-services
"${compose[@]}" stop api worker web setup
phase=backup
mkdir -p -- "$backup_dir"
backup_path="$(mktemp -d "$backup_dir/$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")"
"${compose[@]}" exec -T db sh -eu -c 'pg_dump --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --format=custom' > "$backup_path/database.dump.partial"
"${compose[@]}" exec -T db pg_restore --list < "$backup_path/database.dump.partial" >/dev/null
mv -- "$backup_path/database.dump.partial" "$backup_path/database.dump"
"${compose[@]}" run --rm --no-deps --entrypoint sh setup -eu -c '
  cd /data
  set --
  for directory in uploads feedback-screenshots; do
    if [ -d "$directory" ]; then set -- "$@" "$directory"; fi
  done
  if [ "$#" -gt 0 ]; then tar -czf - "$@"; else tar -czf - --files-from /dev/null; fi
' > "$backup_path/files.tar.gz.partial"
tar -tzf "$backup_path/files.tar.gz.partial" >/dev/null
mv -- "$backup_path/files.tar.gz.partial" "$backup_path/files.tar.gz"
printf '数据库：%s\n操作：%s\n仓库：%s\n' "$db_name" "$mode" "$ROOT_DIR" > "$backup_path/info.txt"
backup_verified=true
printf '备份完成：%s\n' "$backup_path"

if [[ "$mode" == reset-db ]]; then
  phase=reset-database
  # Quoted command arguments handle database names without interpolating them into SQL.
  "${compose[@]}" exec -T db sh -eu -c '
    dropdb --username="$POSTGRES_USER" --maintenance-db=postgres --force -- "$POSTGRES_DB"
    createdb --username="$POSTGRES_USER" --owner="$POSTGRES_USER" -- "$POSTGRES_DB"
  '
fi

phase=migrate-and-seed
"${compose[@]}" run --rm --no-deps setup
phase=start-services
# setup has already completed successfully; do not run it a second time through depends_on.
"${compose[@]}" up -d --no-deps api worker web
if [[ "$https" == true ]]; then "${compose[@]}" up -d --no-deps caddy; fi
phase=health-check
"${compose[@]}" exec -T web node --input-type=module -e '
  const deadline = Date.now() + 120_000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      for (const path of ["/api/health", "/"]) {
        const response = await fetch(`http://127.0.0.1:3000${path}`, { signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
        await response.arrayBuffer();
      }
      console.log("网页和 API 健康检查通过");
      process.exit(0);
    } catch (error) { lastError = error; }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  console.error("健康检查失败：", lastError?.message);
  process.exit(1);
'
worker_id="$("${compose[@]}" ps --status running -q worker)"
[[ -n "$worker_id" ]] || die 'worker 未运行，请检查 Compose 日志'
"${compose[@]}" ps
printf '\n部署完成。备份：%s\n' "$backup_path"
printf '采集、模型和推送开关沿用 .env；查看日志：docker compose logs --tail 100 api worker web\n'
