# Changelog

All notable changes to NPMDeck will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.1] - 2026-12-22

### Fixed
- Saving "Custom HTML" as the default site failed with HTTP 400, and saved HTML was not loaded
- Values in `.env` did not reach the server configuration. Check `PORT` and `NPM_API_URL` in your `.env` before updating: they were ignored until now, so the server used port 3000 and `http://localhost:81`. Container environment variables are not affected.
- The development server follows the `PORT` from `.env`
- The settings page shows an error and disables saving when the current settings cannot be loaded
- Requests to Nginx Proxy Manager were cut off after 30 seconds without an error. The limit is now 15 minutes, as in Nginx Proxy Manager itself, and a timeout returns a JSON 504. `PROXY_TIMEOUT` controls the limit; `REQUEST_TIMEOUT` no longer affects it.

### Changed
- Rate limiting is now disabled in `.env.production`. It never took effect before, and its limit of 100 requests per 15 minutes includes assets. If your own `.env` enables it, it now becomes active.

### CI
- Unit tests run on pull requests to `main`

## [0.4.0] - 2026-12-22

### Security
- Updated all dependencies with known vulnerabilities. `pnpm audit --prod` reports no findings; two moderate findings remain in the development-only package `nodemon`.

### Changed
- Docker images, CI and local development use Node.js 24 (Node.js 20 is end of life)
- Migrated to Vite 8, TypeScript 6, jsdom 31, express-rate-limit 8 and react-dropzone 20
- Updated all other packages within their current major version, including React 19.3 and MUI 7.3.11
- Dropping several files on the import dialog now loads the first one instead of rejecting all
- Minimum browser versions follow the Vite 8 defaults: Chrome/Edge 111, Firefox 114, Safari 16.4
- With rate limiting enabled, IPv6 clients are counted per /56 network
- The development container uses pnpm with the pinned version

### Fixed
- `/health` always reported the Nginx Proxy Manager backend as unhealthy
- API calls return a JSON error with a matching status code when the backend refuses the connection or its hostname cannot be resolved
- The server exits with an error instead of reporting success when its port is already in use
- Container health checks in `docker-compose.yml` used `curl`, which the image does not contain

## [0.3.2] - 2026-12-22

### Fixed
- Production server crashed on startup because of a wildcard route that Express 5 rejects. This affected the Docker images since 0.1.4.
- Blank page when opening NPMDeck over plain HTTP through a LAN IP or hostname
- Docker build failed with current pnpm releases; the pnpm version is now pinned in `package.json`

### Changed
- Split oversized components into sub-components (#103)
- Expanded test coverage with component, hook and integration tests (#104)
- Propagated the BaseEntity hierarchy across all API entity types (#105)
- Added explicit return type interfaces to hooks (#106)
- Extracted shared filter constants (#89)

### CI
- The amd64 Docker image is started and checked before images are published

## [0.3.1] - 2026-02-14

### Added
- Dashboard with system overview and statistics
- Proxy Hosts management (CRUD, enable/disable, bulk actions)
- Redirection Hosts management (CRUD, enable/disable, bulk actions)
- 404 Hosts management (CRUD, enable/disable, bulk actions)
- Streams management (CRUD, enable/disable, bulk actions)
- SSL Certificate management (CRUD, renew, Let's Encrypt integration)
- Access Lists management (CRUD, authorization and client rules)
- User management (CRUD, permissions, password change)
- Settings page with configuration options
- Audit Log with clickable object references
- Import/Export functionality for all entity types
- Global search across all entities
- Dark/Light mode with theme customization
- Token stack / multi-account support with automatic token refresh
- Permission system with role-based access control
- Mobile responsive layout
- Docker image with docker-compose integration
- Cross-reference connections between Proxy Hosts and Redirection Hosts

### Code Quality (Epic #41)
- Extracted shared utility functions and custom hooks (#42)
- Created centralized constants for hardcoded values (#43)
- Established BaseEntity type hierarchy (#44)
- Eliminated all `any` types in API layer (#45)
- Eliminated all `any` types in DataTable components (#46)
- Eliminated all `any` types in hooks (#47)
- Consolidated duplicate type definitions (#48)
- Unified API layer patterns with standardized CRUD operations (#49)
- Added missing return type annotations (#50)
- Replaced all `console.error` calls with project logger (#51)
- Added memoization with `useMemo`/`useCallback` across components (#52)
- Extracted oversized components into focused sub-components (#53)
- Created `useEntityCrud` hook for page-level CRUD deduplication (#54)
- Removed dead code and unused files (#55)
- Added accessibility improvements: aria-labels, keyboard navigation, screen reader support (#56)
- Improved error handling: ErrorBoundaries, `Promise.allSettled` for bulk operations, user feedback (#57)
- Final validation: zero lint warnings, zero type errors, production build passing (#58)

### Technical Stack
- React 18 with TypeScript (strict mode)
- Material-UI (MUI) v7
- Vite build tool
- React Router v6
- Zustand for auth state management
- React Context API for theme, toast, and search
- Emotion (CSS-in-JS)
- ESLint with TypeScript and React plugins
