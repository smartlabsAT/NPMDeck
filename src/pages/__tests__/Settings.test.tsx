import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders, screen, userEvent, waitFor } from '../../test/utils'
import { settingsApi } from '../../api/settings'
import type { Setting } from '../../api/settings'
import Settings from '../Settings'

vi.mock('../../api/settings', () => ({
  settingsApi: {
    getAll: vi.fn(),
    update: vi.fn(),
  },
}))

const SAVED_HTML = '<h1>Saved page</h1>'

const createDefaultSite = (value: string, meta: Setting['meta'] = {}): Setting => ({
  id: 'default-site',
  name: 'Default Site',
  description: 'What to show when Nginx is hit with an unknown Host',
  value,
  meta,
})

const save = async (): Promise<void> => {
  await userEvent.click(screen.getByRole('button', { name: /save default site settings/i }))
}

describe('Settings default site', () => {
  beforeEach(() => {
    vi.mocked(settingsApi.update).mockReset()
    vi.mocked(settingsApi.update).mockResolvedValue(createDefaultSite('html'))
  })

  it('loads saved custom HTML and sends it in the format NPM expects', async () => {
    vi.mocked(settingsApi.getAll).mockResolvedValue([createDefaultSite('html', { html: SAVED_HTML })])
    renderWithProviders(<Settings />)

    expect(await screen.findByDisplayValue(SAVED_HTML)).toBeInTheDocument()
    await save()

    await waitFor(() => {
      expect(settingsApi.update).toHaveBeenCalledWith('default-site', {
        value: 'html',
        meta: { html: SAVED_HTML },
      })
    })
  })

  it('does not allow saving when the current settings could not be loaded', async () => {
    vi.mocked(settingsApi.getAll).mockRejectedValue(new Error('Backend unavailable'))
    renderWithProviders(<Settings />)

    expect(await screen.findByText('Backend unavailable')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /save default site settings/i })).toBeDisabled()
  })

  it('keeps settings it does not display when saving', async () => {
    const meta = { redirect: 'https://example.com' }
    vi.mocked(settingsApi.getAll).mockResolvedValue([createDefaultSite('redirect', meta)])
    renderWithProviders(<Settings />)

    await screen.findByRole('button', { name: /save default site settings/i })
    await save()

    await waitFor(() => {
      expect(settingsApi.update).toHaveBeenCalledWith('default-site', { value: 'redirect', meta })
    })
  })
})
