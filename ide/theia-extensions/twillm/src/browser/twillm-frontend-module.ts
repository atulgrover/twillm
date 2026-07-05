import { ContainerModule } from 'inversify';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { CommandContribution, MenuContribution } from '@theia/core/lib/common';
import { TwillmFrontendContribution } from './extension';

export default new ContainerModule((bind) => {
  bind(TwillmFrontendContribution).toSelf().inSingletonScope();
  bind(FrontendApplicationContribution).toService(TwillmFrontendContribution);
  bind(CommandContribution).toService(TwillmFrontendContribution);
  bind(MenuContribution).toService(TwillmFrontendContribution);
});
