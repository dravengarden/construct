# NixOS module for the Storybook Review service. Hawk imports it from this
# repository's flake (like Argus) and enables it in services/storybook-review.
{ self }:
{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.services.storybook-review;
in
{
  options.services.storybook-review = {
    enable = lib.mkEnableOption "Storybook Review Host, feedback service, and agent socket";
    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
      defaultText = lib.literalExpression "storybook-review.packages.\${system}.default";
      description = "Package providing bin/storybook-review and share/storybook-review/host.";
    };
    port = lib.mkOption {
      type = lib.types.port;
      default = 47621;
      description = "Loopback HTTP port the reserved Host route proxies to.";
    };
    hostOrigin = lib.mkOption {
      type = lib.types.strMatching "https:/{2}[a-z0-9.-]+(:[0-9]+)?";
      default = "https:" + "//storybook-review.columbus.stormbird.xyz";
      description = "Exact Host origin; /api requests must carry it.";
    };
    agentUids = lib.mkOption {
      type = lib.types.listOf lib.types.ints.unsigned;
      default = [ ];
      example = [ 1000 ];
      description = ''
        Peer uids allowed on the agent socket (/run/storybook-review/agent.sock).
        Authorization uses the kernel-attested SO_PEERCRED uid. Empty admits
        only the service user itself.
      '';
    };
    user = lib.mkOption {
      type = lib.types.str;
      example = "draven";
      description = ''
        Account the service runs as. Agents register review files by path
        anywhere they work (typically their worktrees), so the service reads
        them with this user's permissions (home and system are read-only).
      '';
    };
    routerUrl = lib.mkOption {
      type = lib.types.str;
      default = "http:" + "//127.0.0.1:8690";
      description = "Local hawk-routes router used to fetch Storybooks under routerSuffixes (empty disables).";
    };
    cdpUrl = lib.mkOption {
      type = lib.types.str;
      default = "http:" + "//127.0.0.1:9222";
      description = "Headless Chrome DevTools endpoint used to capture canvas snapshots (empty disables).";
    };
    routerSuffixes = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ".columbus.stormbird.xyz" ];
      description = "Storybook host suffixes fetched through routerUrl with the site Host header.";
    };
  };

  config = lib.mkIf cfg.enable {
    environment.systemPackages = [ cfg.package ];

    systemd.services.storybook-review = {
      description = "Storybook Review service";
      wantedBy = [ "multi-user.target" ];
      after = [ "network.target" ];
      environment = {
        SBR_PORT = toString cfg.port;
        SBR_LISTEN = "127.0.0.1";
        SBR_HOST_ORIGIN = cfg.hostOrigin;
        SBR_ROUTER_URL = cfg.routerUrl;
        SBR_CDP_URL = cfg.cdpUrl;
        SBR_ROUTER_SUFFIXES = lib.concatStringsSep "," cfg.routerSuffixes;
        SBR_HOST_DIR = "${cfg.package}/share/storybook-review/host";
        SBR_AGENT_UIDS = lib.concatMapStringsSep "," toString cfg.agentUids;
      };
      serviceConfig = {
        ExecStart = "${lib.getExe cfg.package} serve";
        User = cfg.user;
        StateDirectory = "storybook-review";
        StateDirectoryMode = "0700";
        RuntimeDirectory = "storybook-review";
        RuntimeDirectoryMode = "0755";
        UMask = "0077";
        ProtectSystem = "strict";
        ProtectHome = "read-only";
        PrivateTmp = true;
        PrivateDevices = true;
        ProtectKernelTunables = true;
        ProtectKernelModules = true;
        ProtectControlGroups = true;
        ProtectClock = true;
        ProtectHostname = true;
        RestrictNamespaces = true;
        RestrictRealtime = true;
        LockPersonality = true;
        NoNewPrivileges = true;
        CapabilityBoundingSet = "";
        RestrictAddressFamilies = [
          "AF_UNIX"
          "AF_INET"
          "AF_INET6"
        ];
        SystemCallArchitectures = "native";
        Restart = "on-failure";
        RestartSec = 2;
        MemoryMax = "512M";
        TasksMax = 64;
      };
    };
  };
}
