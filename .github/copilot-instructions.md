# Copilot Instructions for pyit600 (TypeScript)

This repository contains `pyit600`, an asynchronous TypeScript/Node.js client for controlling Salus iT600 smart home devices via the Salus UG600 universal gateway.

## Architecture & Core Components

- **Entry Point**: `IT600Gateway` (in `src/gateway.ts`) is the central class. It manages the connection, state polling, and device control.
- **Data Models**: Device states are represented as interfaces defined in `src/models.ts` (e.g., `ClimateDevice`, `BinarySensorDevice`, `SwitchDevice`).
- **Communication**: The library uses `axios` for all network communication.
- **Encryption**: `IT600Encryptor` (in `src/encryptor.ts`) handles the specific encryption (AES-256-CBC) required to talk to the gateway.
- **Concurrency**: The gateway hardware has limited concurrency support. `IT600Gateway` uses `async-mutex` to serialize requests. **Always** respect this lock when adding new network interactions.

## Coding Conventions

- **TypeScript**: Use strict typing. Interfaces for data models.
- **Asynchronous First**: All I/O operations must be asynchronous using `async`/`await`.
- **Constants**: Define all protocol constants, device states, and feature flags in `src/const.ts`. Avoid magic strings/numbers in logic code.
- **Logging**: Use `console` methods or a logger interface.
- **Project Structure**: Source code in `src/`, compiled output in `dist/`.

## Key Workflows

### Connection & Polling

1.  **Initialize**: `const gateway = new IT600Gateway(euid, host);`
2.  **Connect**: `await gateway.connect();`
3.  **Poll**: `await gateway.pollStatus();` triggers a refresh of all device states.

### State Updates

- The library uses a callback mechanism for updates.
- Users register callbacks via methods like `addClimateUpdateCallback`.
- When `pollStatus()` runs, it updates internal state dictionaries and fires relevant callbacks.

### Device Control

- Control methods (e.g., `setClimateDeviceTemperature`) are methods on `IT600Gateway`.
- These methods typically send a command to the gateway and should ideally trigger a poll or state update confirmation.

## Testing & Debugging

- **CLI/Demo**: `src/cli.ts` is a functional CLI tool. Use it to test connectivity and basic commands against a real gateway.
  - Usage: `npm start -- --host <IP> --euid <EUID> --debug`
- **Build**: `npm run build` to compile TypeScript using Vite (Library Mode). Output is in `dist/`.

## Common Patterns

- **EUID**: The Extended Unique Identifier is crucial for connection. If the printed EUID fails, `0000000000000000` is a known fallback.
- **Device IDs**: Devices are identified by string IDs.
- **Error Handling**: Errors are thrown as standard JS `Error` objects.

## Legacy Code

- The original Python implementation is preserved in `legacy_python/` for reference.
