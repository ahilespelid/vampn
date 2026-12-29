<?php

namespace App\Filament\Support;

use App\Filament\Resources\UserResource;
use App\Models\User;
use Filament\Actions\Action;

/** Действия с ключами на обычной странице: ключ передаётся аргументом id, на карточке без него - ключ самой карточки. */
trait ActsOnKeys
{
    private function onKey(Action $a): Action
    {
        return $a->record(fn (array $arguments) => User::find($arguments['id'] ?? 0) ?? ($this->record ?? null));
    }

    public function keyAction(): Action
    {
        return $this->onKey(UserResource::keyAction())->color('gray');
    }

    public function reissueAction(): Action
    {
        return $this->onKey(UserResource::reissueAction());
    }

    public function moveAction(): Action
    {
        return $this->onKey(UserResource::moveAction());
    }

    public function emailAction(): Action
    {
        return $this->onKey(UserResource::emailAction());
    }

    public function makeAdminAction(): Action
    {
        return $this->onKey(UserResource::makeAdminAction());
    }

    public function makeUserAction(): Action
    {
        return $this->onKey(UserResource::makeUserAction());
    }

    public function revokeAction(): Action
    {
        return $this->onKey(UserResource::revokeAction());
    }

    public function restoreAction(): Action
    {
        return $this->onKey(UserResource::restoreAction());
    }

    public function deleteKeyAction(): Action
    {
        return $this->onKey(UserResource::deleteAction());
    }

    public function subscriptionAction(): Action
    {
        return $this->onKey(UserResource::subscriptionAction());
    }

    public function foreverAction(): Action
    {
        return $this->onKey(UserResource::foreverAction());
    }

    public function endForeverAction(): Action
    {
        return $this->onKey(UserResource::endForeverAction());
    }

    public function blockAction(): Action
    {
        return $this->onKey(UserResource::blockAction());
    }

    public function unblockAction(): Action
    {
        return $this->onKey(UserResource::unblockAction());
    }

    public function signOutAction(): Action
    {
        return $this->onKey(UserResource::signOutAction());
    }

    public function limitAction(): Action
    {
        return $this->onKey(UserResource::limitAction());
    }

    public function pauseAction(): Action
    {
        return $this->onKey(UserResource::pauseAction());
    }

    public function resumeAction(): Action
    {
        return $this->onKey(UserResource::resumeAction());
    }

    public function extendAction(): Action
    {
        return $this->onKey(UserResource::extendAction());
    }
}
