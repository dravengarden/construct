# NixOS module for the Construct service. Hawk imports it from this
# repository's flake (like Argus) and enables it in services.construct.
{ self }:
{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.services.construct;
in
{
  options.services.construct = lib.mkOption {
    type = lib.types.submodule {
      options = {
        enable = lib.mkEnableOption "Construct Host, feedback service, and agent socket";
        package = lib.mkOption {
          type = lib.types.package;
          default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
          defaultText = lib.literalExpression "construct.packages.\${system}.default";
          description = "Package providing bin/construct and share/construct/host.";
        };
        port = lib.mkOption {
          type = lib.types.port;
          default = 47621;
          description = "Loopback HTTP port the reserved Host route proxies to.";
        };
        hostOrigin = lib.mkOption {
          type = lib.types.strMatching "https:/{2}[a-z0-9.-]+(:[0-9]+)?";
          default = "https:" + "//construct.columbus.stormbird.xyz";
          description = "Exact Host origin; /api requests must carry it.";
        };
        velaPackage = lib.mkOption {
          type = lib.types.nullOr lib.types.package;
          default = null;
          description = ''
            Vela package whose `vela maintain` compresses and retains the local
            telemetry stream (/var/lib/construct/telemetry, a Vela LogFs
            format-2 directory) and whose `vela query` reads sealed segments
            for summaries. Null keeps raw files and prunes them in the service.
          '';
        };
        agentUids = lib.mkOption {
          type = lib.types.listOf lib.types.ints.unsigned;
          default = [ ];
          example = [ 1000 ];
          description = ''
            Peer uids allowed on the agent socket (/run/construct/agent.sock).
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
          description = "Local hawk-routes router used to fetch sites under routerSuffixes (empty disables).";
        };
        cdpUrl = lib.mkOption {
          type = lib.types.str;
          default = "http:" + "//127.0.0.1:9222";
          description = "Headless Chrome DevTools endpoint used to capture canvas snapshots (empty disables).";
        };
        routerSuffixes = lib.mkOption {
          type = lib.types.listOf lib.types.str;
          default = [ ".columbus.stormbird.xyz" ];
          description = "Host suffixes of sites fetched through routerUrl with the site Host header.";
        };
      };
    };
    default = { };
    description = "Construct service options.";
  };

  config = lib.mkIf cfg.enable {
    environment.systemPackages = [ cfg.package ];

    systemd.services.construct = {
      description = "Construct service";
      wantedBy = [ "multi-user.target" ];
      after = [ "network.target" ];
      environment = {
        CONSTRUCT_PORT = toString cfg.port;
        CONSTRUCT_LISTEN = "127.0.0.1";
        CONSTRUCT_HOST_ORIGIN = cfg.hostOrigin;
        CONSTRUCT_ROUTER_URL = cfg.routerUrl;
        CONSTRUCT_CDP_URL = cfg.cdpUrl;
        CONSTRUCT_ROUTER_SUFFIXES = lib.concatStringsSep "," cfg.routerSuffixes;
        CONSTRUCT_HOST_DIR = "${cfg.package}/share/construct/host";
        CONSTRUCT_AGENT_UIDS = lib.concatMapStringsSep "," toString cfg.agentUids;
        CONSTRUCT_VELA_BIN = lib.optionalString (cfg.velaPackage != null) "${cfg.velaPackage}/bin/vela";
      };
      serviceConfig = {
        ExecStart = "${lib.getExe cfg.package} serve";
        User = cfg.user;
        StateDirectory = "construct";
        StateDirectoryMode = "0700";
        RuntimeDirectory = "construct";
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
