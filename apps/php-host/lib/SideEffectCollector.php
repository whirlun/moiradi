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

    /** @var list<array{userId: int, currencyCode: string, delta: int, operation: string, reason?: string}> */
    private array $creditAdjustments = [];

    /** @var list<array{userId: int, type: string, title: string, body?: string, linkUrl?: string, actorUserId?: int|null}> */
    private array $notifications = [];

    /** @var list<array{fromUserId: int, toUserId: int, body: string, subject?: string}> */
    private array $directMessages = [];

    /** @var list<array{actorUserId?: int|null, action: string, entityType: string, entityId: int, metadata: array<string, mixed>}> */
    private array $auditLogs = [];

    /** @var array{username: string, password: string, cookietime: int}|null */
    private ?array $sessionLogin = null;

    private bool $sessionLogout = false;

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
        if (
            preg_match('/^[a-zA-Z0-9_-]{1,64}$/', $name) !== 1 ||
            str_starts_with(strtolower($name), 'moiradi_')
        ) {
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

    public function adjustCredit(
        int $userId,
        string $currencyCode,
        int $delta,
        string $operation = 'legacy_php_plugin',
        ?string $reason = null
    ): void {
        if ($userId <= 0 || $currencyCode === '' || $delta === 0) {
            return;
        }
        $adj = [
            'userId' => $userId,
            'currencyCode' => $currencyCode,
            'delta' => $delta,
            'operation' => $operation !== '' ? $operation : 'legacy_php_plugin',
        ];
        if ($reason !== null && $reason !== '') {
            $adj['reason'] = $reason;
        }
        $this->creditAdjustments[] = $adj;
    }

    public function notify(
        int $userId,
        string $title,
        string $type = 'legacy_php',
        ?string $body = null,
        ?string $linkUrl = null,
        ?int $actorUserId = null
    ): void {
        if ($userId <= 0 || trim($title) === '') {
            return;
        }
        $notif = [
            'userId' => $userId,
            'type' => $type !== '' ? $type : 'legacy_php',
            'title' => $title,
        ];
        if ($body !== null && $body !== '') {
            $notif['body'] = $body;
        }
        if ($linkUrl !== null && $linkUrl !== '') {
            $notif['linkUrl'] = $linkUrl;
        }
        if ($actorUserId !== null && $actorUserId > 0) {
            $notif['actorUserId'] = $actorUserId;
        }
        $this->notifications[] = $notif;
    }

    public function sendDirectMessage(
        int $fromUserId,
        int $toUserId,
        string $body,
        ?string $subject = null
    ): void {
        if ($fromUserId <= 0 || $toUserId <= 0 || $fromUserId === $toUserId || trim($body) === '') {
            return;
        }
        $dm = [
            'fromUserId' => $fromUserId,
            'toUserId' => $toUserId,
            'body' => $body,
        ];
        if ($subject !== null && trim($subject) !== '') {
            $dm['subject'] = $subject;
        }
        $this->directMessages[] = $dm;
    }

    /**
     * @param array<string, mixed> $metadata
     */
    public function recordAuditLog(
        string $action,
        ?int $actorUserId = null,
        string $entityType = 'plugin',
        int $entityId = 0,
        array $metadata = []
    ): void {
        if (trim($action) === '') {
            return;
        }
        $this->auditLogs[] = [
            'actorUserId' => $actorUserId,
            'action' => $action,
            'entityType' => $entityType !== '' ? $entityType : 'plugin',
            'entityId' => max(0, $entityId),
            'metadata' => $metadata,
        ];
    }

    public function sessionLogin(string $username, string $password, int $cookietime = 0): void
    {
        if (trim($username) === '' || $password === '') {
            return;
        }
        $this->sessionLogout = false;
        $this->sessionLogin = [
            'username' => trim($username),
            'password' => $password,
            'cookietime' => max(0, $cookietime),
        ];
    }

    public function sessionLogout(): void
    {
        $this->sessionLogin = null;
        $this->sessionLogout = true;
    }

    /**
     * Returns an array matching BridgeSideEffectsSchema in TS.
     *
     * @return array<string, mixed>
     */
    public function toArray(): array
    {
        $out = [
            'invalidateCaches' => array_keys($this->invalidateCaches),
            'events' => $this->events,
            'setCookies' => $this->setCookies,
            'creditAdjustments' => $this->creditAdjustments,
            'notifications' => $this->notifications,
            'directMessages' => $this->directMessages,
            'auditLogs' => $this->auditLogs,
        ];
        if ($this->sessionLogin !== null) {
            $out['sessionLogin'] = $this->sessionLogin;
        }
        if ($this->sessionLogout) {
            $out['sessionLogout'] = true;
        }
        return $out;
    }
}
