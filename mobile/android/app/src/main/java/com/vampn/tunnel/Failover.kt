package com.vampn.tunnel

/**
 * Когда уходить с замолчавшего сервера и когда снимать туннель совсем. Только счёт, без Android: сроки те же, что в
 * mobile/src/failover.ts (там iPhone). Время - монотонное (мс): пока телефон спит, оно стоит, и сон не выглядит молчанием сервера.
 *
 * Решение владельца (29.12.2026): промолчали все серверы ключа - туннель снимается и интернет идёт напрямую, человек видит
 * «Нет связи с сервером VPN». Приложение пробует серверы дальше и, как только какой-то ответит, включает VPN само.
 */
class Failover(private val count: Int) {
  /** Сколько серверов подряд не ответило и сколько кругов (и проб) прошло впустую. */
  private var failed = 0
  private var circles = 0
  private var startedAt = 0L
  private var rx = 0L
  private var tx = 0L
  private var silentSince = -1L
  /** Туннель поднят только чтобы проверить сервер, пока интернет идёт напрямую. */
  private var probing = false

  /** Туннель поднят на сервере только что: ожидание ответа считается отсюда. probe - это проверка после «напрямую». */
  fun started(now: Long, probe: Boolean = false) {
    startedAt = now
    rx = 0
    tx = 0
    silentSince = -1
    probing = probe
  }

  /** Сети нет совсем (самолёт, метро): сервер ни при чём, отсчёт начнётся, когда она появится. */
  fun offline(now: Long) {
    startedAt = now
    silentSince = -1
  }

  /** answered - рукопожатие с этим сервером было; rx и tx - счётчики туннеля. true - этот сервер не годится. */
  fun look(answered: Boolean, rx: Long, tx: Long, now: Long): Boolean {
    if (answered) {
      failed = 0
      circles = 0
      probing = false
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
    return now - startedAt >= if (probing) PROBE_MS else FIRST_HANDSHAKE_MS
  }

  /** Сервер не годится. true - не ответил никто (или проба не удалась): туннель снять, интернет напрямую. */
  fun advanced(): Boolean {
    if (probing) {
      circles += 1
      return true
    }
    failed += 1
    if (failed >= count) {
      failed = 0
      circles += 1
      return true
    }
    return false
  }

  /** Сколько ждать с интернетом напрямую до следующей пробы: первые 10 минут - полминуты, дальше реже. */
  fun directWait(): Long = if (circles <= 20) RETRY_ALL_MS else RETRY_MAX_MS

  companion object {
    const val FIRST_HANDSHAKE_MS = 10_000L
    /** Живой сервер отвечает на рукопожатие за доли секунды: проба держит интернет закрытым не дольше этого. */
    const val PROBE_MS = 5_000L
    /** Живой сервер отвечает на любые данные не позже чем через 10 с (так устроен WireGuard). */
    const val SILENT_MS = 14_000L
    /** Меньше - только «я здесь» раз в 25 с, на него ответа не бывает. */
    const val SILENT_BYTES = 300L
    const val RETRY_ALL_MS = 30_000L
    const val RETRY_MAX_MS = 120_000L
  }
}
