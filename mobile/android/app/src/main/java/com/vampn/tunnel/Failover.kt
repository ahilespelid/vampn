package com.vampn.tunnel

/**
 * Когда уходить с замолчавшего сервера. Только счёт, без Android: сроки и правила те же, что в mobile/src/failover.ts (там iPhone).
 * Время - монотонное (мс): пока телефон спит, оно стоит, и сон не выглядит молчанием сервера.
 */
class Failover(private val count: Int) {
  /** Сколько серверов подряд не ответило и сколько полных кругов прошло впустую. */
  private var failed = 0
  private var circles = 0
  private var startedAt = 0L
  private var rx = 0L
  private var tx = 0L
  private var silentSince = -1L

  /** Туннель поднят на сервере только что: ожидание ответа считается отсюда. */
  fun started(now: Long) {
    startedAt = now
    rx = 0
    tx = 0
    silentSince = -1
  }

  /** Сети нет совсем (самолёт, метро): сервер ни при чём, отсчёт начнётся, когда она появится. */
  fun offline(now: Long) {
    startedAt = now
    silentSince = -1
  }

  /** answered - рукопожатие с этим сервером было; rx и tx - счётчики туннеля. true - пора на следующий сервер. */
  fun look(answered: Boolean, rx: Long, tx: Long, now: Long): Boolean {
    if (count < 2) {
      return false
    }
    if (answered) {
      failed = 0
      circles = 0
      if (rx != this.rx) {
        this.rx = rx
        this.tx = tx
        silentSince = -1
        return false
      }
      if (silentSince < 0) {
        if (tx - this.tx >= SILENT_BYTES) {
          silentSince = now
        }
        return false
      }
      return now - silentSince >= SILENT_MS
    }
    // промолчали все: следующий круг не сразу и с каждым разом реже, чтобы не сажать батарею
    val wait = if (failed + 1 < count) FIRST_HANDSHAKE_MS else minOf(RETRY_ALL_MS shl minOf(circles, 4), RETRY_MAX_MS)
    return now - startedAt >= wait
  }

  /** Уходим на следующий сервер. */
  fun advanced() {
    if (failed + 1 < count) {
      failed += 1
    } else {
      failed = 0
      circles += 1
    }
  }

  companion object {
    const val FIRST_HANDSHAKE_MS = 10_000L
    /** Живой сервер отвечает на любые данные не позже чем через 10 с (так устроен WireGuard). */
    const val SILENT_MS = 14_000L
    /** Меньше - только «я здесь» раз в 25 с, на него ответа не бывает. */
    const val SILENT_BYTES = 300L
    const val RETRY_ALL_MS = 30_000L
    const val RETRY_MAX_MS = 300_000L
  }
}
