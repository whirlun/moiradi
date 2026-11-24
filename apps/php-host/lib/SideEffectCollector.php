<?php
declare(strict_types=1);

/**
 * Collects side effects emitted during legacy PHP template/plugin execution
 * so Moiradi's TypeScript core can invalidate caches, emit domain events,
 * and forward Set-Cookie headers atomically.
 */
final class SideEffectCollector
{
    /** @var array<string, true> */
    private array $invalidateCaches = [];

    /** @var list<array{name: string, payload: array<string, mixed>}> */
    private array $events = [];

    /** @var list<array{name: string, value: string, maxAge?: int, httpOnly?: bool, path?: string}> */
    private array $setCookies = [];

    public function invalidateCache(string $cacheKey): void
    {
        if ($cacheKey !== '') {
            $this->invalidateCaches[$cacheKey] = true;
        }
    }

    /**
     * @param array<string, mixed> $payload
     */
    public function emitEvent(string $name, array $payload = []): void
    {
        if ($name !== '') {
            $this->events[] = [
                'name' => $name,
                'payload' => $payload,
            ];
        }
    }

    public function setCookie(
        string $name,
        string $value,
        ?int $maxAge = null,
        bool $httpOnly = false,
        string $path = '/'
    ): void {
        if ($name === '') {
            return;
        }
        $cookie = [
            'name' => $name,
            'value' => $value,
            'httpOnly' => $httpOnly,
            'path' => $path,
        ];
        if ($maxAge !== null) {
            $cookie['maxAge'] = $maxAge;
        }
        $this->setCookies[] = $cookie;
    }

    /**
     * Returns an array matching BridgeSideEffectsSchema in TS.
     *
     * @return array{
     *   invalidateCaches: list<string>,
     *   events: list<array{name: string, payload: array<string, mixed>}>,
     *   setCookies: list<array{name: string, value: string, maxAge?: int, httpOnly?: bool, path?: string}>
     * }
     */
    public function toArray(): array
    {
        return [
            'invalidateCaches' => array_keys($this->invalidateCaches),
            'events' => $this->events,
            'setCookies' => $this->setCookies,
        ];
    }
}
