{
  description = "Storybook Review — device review Host, feedback service, and CLI for published Storybooks";

  # Match the NixOS release used by Hawk.
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";

  outputs =
    { self, nixpkgs }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };
      storybook-review = pkgs.callPackage ./nix/package.nix { src = self; };
    in
    {
      packages.${system} = {
        inherit storybook-review;
        default = storybook-review;
      };

      nixosModules.default = import ./nix/module.nix { inherit self; };

      devShells.${system}.default = pkgs.mkShell {
        packages = [
          pkgs.bun
          pkgs.nodejs_24
          pkgs.just
          pkgs.sqlite
        ];
      };

      checks.${system} = {
        package = storybook-review;
        module-eval =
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
                services.storybook-review = {
                  enable = true;
                  user = "draven";
                  agentUids = [ 1000 ];
                };
              }
            ];
          }).config.system.build.toplevel;
      };
    };
}
