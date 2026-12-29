import {useAuth} from '../auth';
import {OwnCellsCard} from '../OwnCellsCard';
import {Page} from '../ui';

/**
 * Свой сервер: человек подключает к vampn сервер, который арендовал сам, и выпускает на нём свои ключи прямо в приложении.
 * Взамен vampn может пускать через этот сервер и других людей. Гостю (только ключ друга) пункт не показывается.
 * Адрес vampn и журнал обмена - только у суперадмина, во вкладке «Сервер».
 */
export function OwnServerScreen({onBack}: {onBack: () => void}) {
  const {refreshUser} = useAuth();
  return (
    <Page title="Свой сервер" back={onBack}>
      <OwnCellsCard onChanged={() => refreshUser().catch(() => undefined)} />
    </Page>
  );
}
