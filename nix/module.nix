# NixOS module for the Storybook Canvas service. Hawk imports it from this
# repository's flake (like Argus) and enables it in services/storybook-canvas.
{ self }:
{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.services.storybook-canvas;
in
{
  options.services.storybook-canvas = {
    enable = lib.mkEnableOption "Storybook Canvas Host, feedback service, and agent socket";
    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
      defaultText = lib.literalExpression "storybook-canvas.packages.\${system}.default";
      description = "Package providing bin/storybook-canvas and share/storybook-canvas/host.";
    };
    port = lib.mkOption {
      type = lib.types.port;
      default = 47621;
      description = "Loopback HTTP port the reserved Host route proxies to.";
    };
    hostOrigin = lib.mkOption {
      type = lib.types.strMatching "https:/{2}[a-z0-9.-]+(:[0-9]+)?";
      default = "https:" + "//storybook-canvas.columbus.stormbird.xyz";
      description = "Exact Host origin; /api requests must carry it.";
    };
    clioPackage = lib.mkOption {
      type = lib.types.nullOr lib.types.package;
      default = null;
      description = ''
        Clio package whose `clio maintain` compresses and retains the local
        telemetry stream (/var/lib/storybook-canvas/telemetry, a Clio LogFs
        directory). Null keeps raw files and prunes them in the service.
      '';
    };
    legacyOrigins = lib.mkOption {
      type = lib.types.listOf (lib.types.strMatching "https:/{2}[a-z0-9.-]+(:[0-9]+)?");
      default = [ ];
      example = [ ("https:" + "//storybook-review.columbus.stormbird.xyz") ];
      description = "Former Host origins (for example before a rename); their requests are redirected to hostOrigin.";
    };
    agentUids = lib.mkOption {
      type = lib.types.listOf lib.types.ints.unsigned;
      default = [ ];
      example = [ 1000 ];
      description = ''
        Peer uids allowed on the agent socket (/run/storybook-canvas/agent.sock).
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

    systemd.services.storybook-canvas = {
      description = "Storybook Canvas service";
      wantedBy = [ "multi-user.target" ];
      after = [ "network.target" ];
      environment = {
        SBR_PORT = toString cfg.port;
        SBR_LISTEN = "127.0.0.1";
        SBR_HOST_ORIGIN = cfg.hostOrigin;
        SBR_ROUTER_URL = cfg.routerUrl;
        SBR_CDP_URL = cfg.cdpUrl;
        SBR_ROUTER_SUFFIXES = lib.concatStringsSep "," cfg.routerSuffixes;
        SBR_HOST_DIR = "${cfg.package}/share/storybook-canvas/host";
        SBR_AGENT_UIDS = lib.concatMapStringsSep "," toString cfg.agentUids;
        SBR_LEGACY_ORIGINS = lib.concatStringsSep "," cfg.legacyOrigins;
        SBR_CLIO_BIN = lib.optionalString (cfg.clioPackage != null) "${cfg.clioPackage}/bin/clio";
      };
      serviceConfig = {
        # One-time move from the pre-rename state directory (Storybook Review).
        # Runs as root before the service user starts; the old directory is
        # left in place for rollback.
        ExecStartPre = "+${pkgs.writeShellScript "storybook-canvas-migrate-state" ''
          old=/var/lib/storybook-review
          new=/var/lib/storybook-canvas
          if [ -d "$old" ] && [ -z "$(ls -A "$new" 2>/dev/null)" ]; then
            cp -a "$old"/. "$new"/
          fi
        ''}";
        ExecStart = "${lib.getExe cfg.package} serve";
        User = cfg.user;
        StateDirectory = "storybook-canvas";
        StateDirectoryMode = "0700";
        RuntimeDirectory = "storybook-canvas";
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
