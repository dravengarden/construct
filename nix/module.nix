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
      default = "https:" + "//sb-review.columbus.stormbird.xyz";
      description = "Exact Host origin; /api requests must carry it.";
    };
    agentUids = lib.mkOption {
      type = lib.types.listOf lib.types.ints.unsigned;
      default = [ ];
      example = [ 1000 ];
      description = ''
        Peer uids allowed on the agent socket (/run/storybook-review/agent.sock).
        Authorization uses the kernel-attested SO_PEERCRED uid, so it applies
        to already-running agent processes without a group re-login.
      '';
    };
    routesDir = lib.mkOption {
      type = lib.types.path;
      default = "/var/lib/hawk-routes";
      description = "hawk-routes state directory (sites.json and confined site generations, read-only).";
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
        SBR_ROUTES_DIR = toString cfg.routesDir;
        SBR_HOST_DIR = "${cfg.package}/share/storybook-review/host";
        SBR_AGENT_UIDS = lib.concatMapStringsSep "," toString cfg.agentUids;
      };
      serviceConfig = {
        ExecStart = "${lib.getExe cfg.package} serve";
        DynamicUser = true;
        StateDirectory = "storybook-review";
        StateDirectoryMode = "0700";
        RuntimeDirectory = "storybook-review";
        RuntimeDirectoryMode = "0755";
        UMask = "0077";
        ProtectSystem = "strict";
        ProtectHome = true;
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
        ReadOnlyPaths = [ (toString cfg.routesDir) ];
        Restart = "on-failure";
        RestartSec = 2;
        MemoryMax = "512M";
        TasksMax = 64;
      };
    };
  };
}
