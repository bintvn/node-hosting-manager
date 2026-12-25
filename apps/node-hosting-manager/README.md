# node-hosting-manager

This project is under construction

## How to install

```bash
npm i -g node-hosting-manager
```

```bash
nhm -v # Version check
nhm -h # See commands
nhm setup # Configure your server before start the server
nhm serve # Start server
```

## Development

```bash
git clone https://github.com/bintvn/node-hosting-manager.git
cd node-hosting-manager
bun install
```

### Setup development for node-hosting-manager backend

```bash
cd apps/node-hosting-manager
bun dev:setup
```

### Development for node-hosting-manager backend

```bash
cd apps/node-hosting-manager
bun dev:serve
```

### Development for dashboard frontend

```bash
cd apps/dashboard
bun dev
```

### Development for client frontend

```bash
cd apps/client
bun dev
```
