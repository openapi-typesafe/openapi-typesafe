/**
 * The options of the Docker, Podman and Compose commands that run or build an image, as data
 * (ADR-048 item 6, round 21). Each table lists the options the reader knows: those that take a
 * value (the next word, or `=value`, or the rest of a short option's word) and those that take
 * none. An option that is in neither list is not known: it may take a value, so the words after
 * it may be shifted, and the reader gives up on the command (container-run-calls.ts) instead of
 * guessing where the image and its arguments start. From the CLI references of Docker 28,
 * Compose 2.39, Podman 5 and podman-compose 1.5.
 */

/** The options of one command: those that take a value, and those that take none. */
export interface OptionTable {
  readonly values: ReadonlySet<string>;
  readonly flags: ReadonlySet<string>;
}

const table = (values: readonly string[], flags: readonly string[]): OptionTable => ({
  values: new Set(values),
  flags: new Set(flags),
});

/** `docker [options] <command>`. */
export const DOCKER_GLOBAL = table(
  [
    ...["--config", "-c", "--context", "-H", "--host", "-l", "--log-level"],
    ...["--tlscacert", "--tlscert", "--tlskey"],
  ],
  ["-D", "--debug", "--tls", "--tlsverify"],
);

/** `podman [options] <command>`. */
export const PODMAN_GLOBAL = table(
  [
    ...["--connection", "-c", "--url", "--identity", "--root", "--runroot", "--log-level"],
    ...["--storage-driver", "--storage-opt", "--cgroup-manager", "--events-backend"],
    ...["--hooks-dir", "--imagestore", "--module", "--network-cmd-path", "--runtime"],
    ...["--runtime-flag", "--ssh", "--tmpdir", "--volumepath", "--config"],
  ],
  ["--remote", "-r", "--syslog", "--debug", "-D", "--noout", "--transient-store"],
);

/** `docker compose [options] <command>`, `docker-compose`, `podman compose`. */
export const COMPOSE_GLOBAL = table(
  [
    ...["-f", "--file", "-p", "--project-name", "--profile", "--project-directory"],
    ...["--env-file", "--ansi", "--progress", "--parallel", "-H", "--host", "--log-level"],
    ...["--podman-args", "--podman-run-args", "--in-pod", "--pod-args"],
  ],
  [
    ...["--compatibility", "--dry-run", "--all-resources", "--no-ansi", "--verbose"],
    ...["--tls", "--tlsverify", "--skip-hostname-check", "--no-normalize", "--no-pod"],
  ],
);

/** `docker run` and `docker container run`, `podman run`: the options that take a value. */
const RUN_VALUES = [
  ...["-a", "--attach", "--add-host", "--annotation", "--blkio-weight", "--blkio-weight-device"],
  ...["--cap-add", "--cap-drop", "--cgroup-parent", "--cgroupns", "--cidfile", "--cpu-period"],
  ...["--cpu-quota", "--cpu-rt-period", "--cpu-rt-runtime", "-c", "--cpu-shares", "--cpus"],
  ...["--cpuset-cpus", "--cpuset-mems", "--device", "--device-cgroup-rule"],
  ...["--device-read-bps", "--device-read-iops", "--device-write-bps", "--device-write-iops"],
  ...["--detach-keys", "--dns", "--dns-option", "--dns-opt", "--dns-search", "--domainname"],
  ...["--entrypoint", "-e", "--env", "--env-file", "--expose", "--gpus", "--group-add"],
  ...["--health-cmd", "--health-interval", "--health-retries", "--health-start-interval"],
  ...["--health-start-period", "--health-timeout", "-h", "--hostname", "--ip", "--ip6", "--ipc"],
  ...["--isolation", "--kernel-memory", "-l", "--label", "--label-file", "--link"],
  ...["--link-local-ip", "--log-driver", "--log-opt", "--mac-address", "-m", "--memory"],
  ...["--memory-reservation", "--memory-swap", "--memory-swappiness", "--mount", "--name"],
  ...["--network", "--net", "--network-alias", "--net-alias", "--oom-score-adj", "--pid"],
  ...["--pids-limit", "--platform", "-p", "--publish", "--pull", "--restart", "--runtime"],
  ...["--security-opt", "--shm-size", "--stop-signal", "--stop-timeout", "--storage-opt"],
  ...["--sysctl", "--tmpfs", "--ulimit", "-u", "--user", "--userns", "--uts", "-v", "--volume"],
  ...["--volume-driver", "--volumes-from", "-w", "--workdir", "--arch", "--os", "--variant"],
  ...["--pod", "--secret", "--authfile", "--uidmap", "--gidmap", "--subuidname"],
  ...["--subgidname", "--env-merge", "--hostuser", "--chrootdirs", "--image-volume"],
  ...["--init-path", "--log-level", "--preserve-fds", "--requires", "--sdnotify", "--seccomp"],
  ...["--systemd", "--timeout", "--tz", "--umask", "--unsetenv", "--cgroups", "--conmon-pidfile"],
];

/** `docker run`: the options that take no value. */
const RUN_FLAGS = [
  ...["-d", "--detach", "-i", "--interactive", "-t", "--tty", "--rm", "--init", "--privileged"],
  ...["--read-only", "-P", "--publish-all", "--sig-proxy", "--no-healthcheck"],
  ...["--oom-kill-disable", "-q", "--quiet", "--disable-content-trust", "--use-api-socket"],
  ...["--replace", "--rmi", "--no-hosts", "--http-proxy", "--read-only-tmpfs", "--passwd"],
  ...["--env-host", "--unsetenv-all"],
];

export const CONTAINER_RUN = table(RUN_VALUES, RUN_FLAGS);

/** `docker compose run`. */
export const COMPOSE_RUN = table(
  [
    ...["--cap-add", "--cap-drop", "--entrypoint", "-e", "--env", "--env-from-file", "-l"],
    ...["--label", "--name", "-p", "--publish", "--pull", "-u", "--user", "-v", "--volume"],
    ...["-w", "--workdir"],
  ],
  [
    ...["-d", "--detach", "-i", "--interactive", "-T", "--no-TTY", "-t", "--tty", "--rm"],
    ...["--no-deps", "--service-ports", "--use-aliases", "--build", "--remove-orphans", "-q"],
    ...["--quiet", "--quiet-pull", "--quiet-build", "--dry-run"],
  ],
);

/** `docker build`, `docker buildx build`, `docker image build`, `podman build`, `buildah bud`. */
export const IMAGE_BUILD = table(
  [
    ...["-t", "--tag", "-f", "--file", "--add-host", "--allow", "--annotation", "--attest"],
    ...["--build-arg", "--build-context", "--builder", "--cache-from", "--cache-to", "--call"],
    ...["--cgroup-parent", "--iidfile", "--label", "--metadata-file", "--network", "-o"],
    ...["--output", "--platform", "--progress", "--provenance", "--sbom", "--secret"],
    ...["--shm-size", "--ssh", "--target", "--ulimit", "-m", "--memory", "--memory-swap"],
    ...["-c", "--cpu-shares", "--cpuset-cpus", "--cpuset-mems", "--cpu-period", "--cpu-quota"],
    ...["--isolation", "--security-opt", "--format", "--authfile", "--build-arg-file"],
    ...["--jobs", "--arch", "--os", "--variant", "--volume", "-v", "--env"],
    ...["--no-cache-filter"],
  ],
  [
    ...["--load", "--push", "-q", "--quiet", "--no-cache", "--pull", "--rm", "--force-rm"],
    ...["--squash", "--compress", "--disable-content-trust", "--check", "--layers"],
    ...["--squash-all", "--tls-verify"],
  ],
);
