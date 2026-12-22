{
  description = "Construct — device review Host, feedback service, and CLI for published Storybooks";

  # Match the NixOS release used by Hawk.
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";

  # Vasco SDD CLI, pinned to the same API v3 revision as Matrix.
  inputs.vasco = {
    url = "github:dravengarden/vasco/134d21fb6309e546d8526443d593bba9376ed2ee";
    inputs.nixpkgs.follows = "nixpkgs";
  };

  outputs =
    { self, nixpkgs, vasco }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };
      construct = pkgs.callPackage ./nix/package.nix { src = self; };
      dotnet-wasm = pkgs.callPackage ./nix/dotnet-wasm.nix { };
      moduleConfig =
        services:
        (nixpkgs.lib.nixosSystem {
          inherit system;
          modules = [
            self.nixosModules.default
            {
              boot.isContainer = true;
              system.stateVersion = "26.05";
              users.users.draven = {
                isNormalUser = true;
                uid = 1000;
              };
              inherit services;
            }
          ];
        }).config;
      serviceOptions = {
        enable = true;
        user = "draven";
        agentUids = [ 1000 ];
      };
      canonicalConfig = moduleConfig { construct = serviceOptions; };
      legacyConfig = moduleConfig {
        storybook-canvas = serviceOptions // { port = 47622; };
      };
    in
    {
      packages.${system} = {
        inherit construct dotnet-wasm;
        default = construct;
      };

      nixosModules.default = import ./nix/module.nix { inherit self; };

      devShells.${system} = {
        default = pkgs.mkShell {
          packages = [
            pkgs.bun
            pkgs.nodejs_24
            pkgs.just
            pkgs.sqlite
            pkgs.strace
            vasco.packages.${system}.default
          ];
        };
        avalonia = pkgs.mkShell {
          packages = [
            pkgs.bun
            pkgs.nodejs_24
            pkgs.just
            pkgs.sqlite
            pkgs.strace
            vasco.packages.${system}.default
            dotnet-wasm
          ];
          LD_LIBRARY_PATH = pkgs.lib.makeLibraryPath [
            pkgs.fontconfig.lib
            pkgs.freetype
            pkgs.zlib
            pkgs.stdenv.cc.cc.lib
          ];
        };
      };

      checks.${system} = {
        package = construct;
        module-eval = canonicalConfig.system.build.toplevel;
        rename-compat = pkgs.callPackage ./nix/rename-check.nix {
          inherit construct canonicalConfig legacyConfig;
        };
        avalonia-wasm = pkgs.callPackage ./nix/avalonia-wasm-check.nix {
          inherit dotnet-wasm;
          src = self;
        };
      };
    };
}
